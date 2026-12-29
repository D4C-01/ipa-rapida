import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import worker from '../src/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const db=new DatabaseSync(':memory:');
for(let n=1;n<=7;n++){
 const migration=['0001_init.sql','0002_encrypted_key_backup.sql','0003_multi_device.sql','0004_unlimited_devices.sql','0005_custom_duration_hours.sql','0006_cloud_patch_r2.sql','0007_native_raw_files.sql'][n-1];
 db.exec(readFileSync(new URL('../migrations/'+migration,import.meta.url),'utf8'));
}
const files=new Map();
const bucket={
 async put(key,body){files.set(key,new Uint8Array(body));},
 async get(key,type){assert.equal(type,'arrayBuffer');const data=files.get(key);return data?data.slice().buffer:null},
 async delete(key){files.delete(key)}
};
const prepare=(sql,args=[])=>({
 bind(...v){return prepare(sql,v)},
 async first(){return db.prepare(sql).get(...args)||null},
 async run(){return db.prepare(sql).run(...args)},
 async all(){return {results:db.prepare(sql).all(...args)}}
});
const env={DB:{prepare,async batch(stmts){db.exec('BEGIN');try{let v=[];for(const s of stmts)v.push(await s.run());db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}},
 ADMIN_PASSWORD:'test-password',SESSION_SECRET:'s'.repeat(64),LICENSE_PEPPER:'p'.repeat(64),PATCH_KV:bucket};
const base='https://example.workers.dev';
const call=async(path,{method='GET',payload=null,headers={}}={})=>{
 const opts={method,headers:{...headers}};
 if(payload!==null){opts.headers['content-type']='application/json';opts.body=JSON.stringify(payload)}
 const res=await worker.fetch(new Request(base+path,opts),env);
 const typ=res.headers.get('content-type')||'';
 return {status:res.status,data:typ.includes('json')?await res.json():await res.arrayBuffer(),headers:res.headers};
};
async function login(){const a=await call('/admin/login',{method:'POST',payload:{password:env.ADMIN_PASSWORD},headers:{origin:base}});
 assert.equal(a.status,200);
 const cookie=a.headers.get('set-cookie').split(';')[0];
 const page=await worker.fetch(new Request(base+'/admin',{headers:{cookie}}),env);
 const html=await page.text();assert.match(html,/Actualizar parches/);
 const csrf=html.match(/const csrf="([^"]+)"/)[1];return {cookie,csrf};
}
const sample=new Uint8Array([...new TextEncoder().encode('EKPATCH\0'),...new TextEncoder().encode('encrypted data placeholder')]);
test('KV privado; autorización KEY; subir, descargar, checksum y bloquear licencia',async()=>{
 const {cookie,csrf}=await login();
 const key=await call('/admin/api/licenses',{method:'POST',payload:{plan:'7D'},headers:{cookie,origin:base,'x-csrf-token':csrf}});
 assert.equal(key.status,201);
 const dev='A'.repeat(32);
 const activation=await call('/api/v1/activate',{method:'POST',payload:{key:key.data.key,device_code:dev}});
 assert.equal(activation.status,200);
 const auth={'authorization':'Bearer '+activation.data.token,'x-device-code':dev};
 const before=await call('/api/v1/patches');assert.equal(before.status,401);
 let admin=await call('/admin/api/patches');assert.equal(admin.status,401);
 const beforeUpload=await call('/api/v1/patches',{headers:auth});assert.deepEqual(beforeUpload.data.patches,[]);
 const badUpload=await call('/admin/api/patches/ejemplo-01?name=Ejemplo&version=1.0',{method:'PUT',headers:{cookie,origin:base,'x-csrf-token':'incorrect','content-type':'application/octet-stream'},payload:null});
 assert.equal(badUpload.status,403);
 let upload=await worker.fetch(new Request(base+'/admin/api/patches/ejemplo-01?name=Ejemplo&version=1.0',{
 method:'PUT',headers:{cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'},body:sample
 }),env);
 assert.equal(upload.status,201);const saved=await upload.json();assert.match(saved.patch.sha256,/^[a-f0-9]{64}$/);assert.equal(files.size,1);
 admin=await call('/admin/api/patches',{headers:{cookie}});assert.equal(admin.data.patches.length,1);
 const available=await call('/api/v1/patches',{headers:auth});assert.equal(available.data.patches.length,1);
 assert.equal(available.data.patches[0].sha256,saved.patch.sha256);
 let file=await call('/api/v1/patches/ejemplo-01/download');assert.equal(file.status,401);
 file=await call('/api/v1/patches/ejemplo-01/download',{headers:{...auth,'x-device-code':'B'.repeat(32)}});assert.equal(file.status,403);
 file=await call('/api/v1/patches/ejemplo-01/download',{headers:auth});assert.equal(file.status,200);assert.equal(file.headers.get('x-patch-sha256'),saved.patch.sha256);assert.deepEqual(new Uint8Array(file.data),sample);
 const hidden=await call('/admin/api/patches/ejemplo-01',{method:'PATCH',payload:{enabled:false},headers:{cookie,origin:base,'x-csrf-token':csrf}});assert.equal(hidden.status,200);
 file=await call('/api/v1/patches/ejemplo-01/download',{headers:auth});assert.equal(file.status,404);
 await call('/admin/api/patches/ejemplo-01',{method:'PATCH',payload:{enabled:true},headers:{cookie,origin:base,'x-csrf-token':csrf}});
 const revoked=await call('/admin/api/licenses/'+key.data.id+'/revoke',{method:'POST',payload:{},headers:{cookie,origin:base,'x-csrf-token':csrf}});assert.equal(revoked.status,200);
 file=await call('/api/v1/patches/ejemplo-01/download',{headers:auth});assert.equal(file.status,403);assert.equal(file.data.error,'revoked');
 const deleted=await call('/admin/api/patches/ejemplo-01',{method:'DELETE',payload:{},headers:{cookie,origin:base,'x-csrf-token':csrf}});assert.equal(deleted.status,200);assert.equal(files.size,0);
});
test('Rechaza archivo no .ekpatch y mantiene intactas las licencias',async()=>{
 const {cookie,csrf}=await login();
 const headers={cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'};
 const invalid=await worker.fetch(new Request(base+'/admin/api/patches/nope?name=mal&version=1.0',{method:'PUT',headers,body:new Uint8Array(50)}),env);
 assert.equal(invalid.status,400);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_patches').get().n,0);
 const original=env.PATCH_KV;
 env.PATCH_KV=null;
 const unavailable=await call('/api/v1/patches');assert.equal(unavailable.status,503);
 env.PATCH_KV=original;
});

test('Actualización rápida: versión automática, reactivar y conservar una sola versión privada',async()=>{
 const {cookie,csrf}=await login();
 const headers={cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'};
 async function put(version){
   const res=await worker.fetch(new Request(base+'/admin/api/patches/aim-neck?name=Aim%20Neck&version='+version,
      {method:'PUT',headers,body:sample}),env);
   assert.equal(res.status,201);return res.json();
 }
 let item=await put('auto');assert.equal(item.patch.version,'v1');assert.equal(item.patch.enabled,true);
 item=await put('auto');assert.equal(item.patch.version,'v2');assert.equal(files.size,1);
 const hidden=await call('/admin/api/patches/aim-neck',{method:'PATCH',payload:{enabled:false},headers});
 assert.equal(hidden.status,200);
 item=await put('auto');assert.equal(item.patch.version,'v3');
 const row=db.prepare('SELECT version,enabled FROM cloud_patches WHERE id=?').get('aim-neck');
 assert.equal(row.version,'v3');assert.equal(row.enabled,1);
 const page=await worker.fetch(new Request(base+'/admin',{headers:{cookie}}),env);
 const html=await page.text();
 assert.match(html,/id="quickPatchForm"/);assert.match(html,/ACTUALIZAR ARCHIVO/);
 assert.match(html,/value="aim-neck"/);
});


test('Archivo binario directo: seis slots nativos, versión automática y licencia activa',async()=>{
 const {cookie,csrf}=await login();
 const bytes=new Uint8Array([0,255,17,22,0,144,77,9,11,24]);
 const headers={cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'};
 const id='aim-chest';
 for(let i=1;i<=2;i++){
  const response=await worker.fetch(new Request(base+`/admin/api/patches/${id}?name=Aim%20Chest&version=auto&format=raw`,{method:'PUT',headers,body:bytes}),env);
  assert.equal(response.status,201);
  const v=await response.json();assert.equal(v.patch.version,'v'+i);assert.equal(v.patch.payload_format,'raw');
 }
 const item=db.prepare('SELECT payload_format FROM cloud_patches WHERE id=?').get(id);assert.equal(item.payload_format,'raw');
 const key=await call('/admin/api/licenses',{method:'POST',payload:{plan:'7D'},headers});
 assert.equal(key.status,201);
 const dev='D'.repeat(32);
 const act=await call('/api/v1/activate',{method:'POST',payload:{key:key.data.key,device_code:dev}});
 assert.equal(act.status,200);
 const auth={authorization:'Bearer '+act.data.token,'x-device-code':dev};
 const entries=await call('/api/v1/patches',{headers:auth});
 assert.equal(entries.status,200);assert.equal(entries.data.patches.find(x=>x.id===id).payload_format,'raw');
 const downloaded=await call(`/api/v1/patches/${id}/download`,{headers:auth});
 assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('x-patch-format'),'raw');
 assert.deepEqual(new Uint8Array(downloaded.data),bytes);
 const del=await call('/admin/api/patches/'+id,{method:'DELETE',payload:{},headers});assert.equal(del.status,200);
});
test('Formato raw no se publica en IDs personalizados',async()=>{
 const {cookie,csrf}=await login();
 const headers={cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'};
 const response=await worker.fetch(new Request(base+'/admin/api/patches/custom-id?name=Custom&version=auto&format=raw',{method:'PUT',headers,body:new Uint8Array([1,2,3])}),env);
 assert.equal(response.status,400);assert.equal((await response.json()).error,'raw_only_for_native_patch');
});

// KV must never allow payloads exceeding the platform value size; avoid a remote KV write.
test('KV: rechaza archivos mayores de 25 MiB',async()=>{
 const {cookie,csrf}=await login();
 const before=files.size;
 const res=await worker.fetch(new Request(base+'/admin/api/patches/aim-neck?name=Aim%20Neck&version=auto&format=raw',{
   method:'PUT',headers:{cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'},
   body:new Uint8Array(25*1024*1024+1)
 }),env);
 assert.equal(res.status,413);
 assert.equal((await res.json()).error,'file_too_large');
 assert.equal(files.size,before);
});

test('KV: detecta corrupcion SHA-256 antes de entregar bytes privados',async()=>{
 const {cookie,csrf}=await login();
 const key=await call('/admin/api/licenses',{method:'POST',payload:{plan:'7D'},headers:{cookie,origin:base,'x-csrf-token':csrf}});
 const dev='F'.repeat(32);
 const act=await call('/api/v1/activate',{method:'POST',payload:{key:key.data.key,device_code:dev}});
 assert.equal(act.status,200);
 const uploaded=await worker.fetch(new Request(base+'/admin/api/patches/magic?name=Magic&version=auto&format=raw',{
   method:'PUT',headers:{cookie,origin:base,'x-csrf-token':csrf,'content-type':'application/octet-stream'},body:new Uint8Array([1,2,3,4])
 }),env);
 assert.equal(uploaded.status,201);
 const keyRow=db.prepare('SELECT object_key FROM cloud_patches WHERE id=?').get('magic');
 files.set(keyRow.object_key,new Uint8Array([9,9,9,9]));
 const res=await call('/api/v1/patches/magic/download',{headers:{authorization:'Bearer '+act.data.token,'x-device-code':dev}});
 assert.equal(res.status,503);assert.equal(res.data.error,'storage_integrity_error');
});
