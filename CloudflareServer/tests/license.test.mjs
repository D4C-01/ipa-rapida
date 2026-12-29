import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import worker from '../src/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/0002_encrypted_key_backup.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/0003_multi_device.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/0004_unlimited_devices.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/0005_custom_duration_hours.sql',import.meta.url),'utf8'));
const prepared = (sql,args=[]) => ({
  bind(...v){return prepared(sql,v)},
  async first(){return db.prepare(sql).get(...args)||null},
  async run(){return db.prepare(sql).run(...args)},
  async all(){return {results:db.prepare(sql).all(...args)}}
});
const env={DB:{prepare:prepared,batch:async statements=>{db.exec('BEGIN');try{const outputs=[];for(const st of statements)outputs.push(await st.run());db.exec('COMMIT');return outputs}catch(e){db.exec('ROLLBACK');throw e}}}, ADMIN_PASSWORD:'admin-secret-REPLACE', SESSION_SECRET:'s'.repeat(64), LICENSE_PEPPER:'p'.repeat(64)};
const base='https://darkrest-api-v2.testing.workers.dev';
async function post(path,payload, cookie, csrf){
 const req=new Request(base+path,{method:'POST',headers:{'content-type':'application/json',origin:base,...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{})},body:JSON.stringify(payload)});
 const res=await worker.fetch(req,env);return {status:res.status,headers:res.headers,data:await res.json()};
}
async function get(path,cookie){const res=await worker.fetch(new Request(base+path,{headers:cookie?{cookie}:{}}),env);return {status:res.status,headers:res.headers,body:await res.text()};}
test('panel protegido, acceso privado y ciclo completo KEY',async()=>{
 let x=await get('/admin');assert.equal(x.status,200);assert.match(x.body,/Contraseña privada/);
 x=await get('/admin/api/licenses');assert.equal(x.status,401);
 let login=await post('/admin/login',{password:'bad'});assert.equal(login.status,401);
 login=await post('/admin/login',{password:env.ADMIN_PASSWORD});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const panel=await get('/admin',cookie);assert.match(panel.body,/Crear nueva KEY/);
 const csrf=panel.body.match(/const csrf="([^"]+)"/)[1];
 let create=await post('/admin/api/licenses',{plan:'30D',note:'Prueba'},cookie,csrf);
 assert.equal(create.status,201,JSON.stringify(create.data));
 const key=create.data.key;assert.match(key,/^BX-([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
 assert.equal(db.prepare('SELECT key_hash FROM licenses').get().key_hash.includes(key),false);
 const device='A'.repeat(32), device2='B'.repeat(32);
 let activate=await post('/api/v1/activate',{key,device_code:device});assert.equal(activate.status,200,JSON.stringify(activate.data));
 assert.match(activate.data.token,/^BS1\.[A-Za-z0-9_-]{43}$/);
 let other=await post('/api/v1/activate',{key,device_code:device2});assert.equal(other.status,403);assert.equal(other.data.error,'device_mismatch');
 let check=await post('/api/v1/check',{token:activate.data.token,device_code:device});assert.equal(check.status,200);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device2});assert.equal(check.status,403);
 // Revocation takes effect on the next online check.
 let change=await post('/admin/api/licenses/'+create.data.id+'/revoke',{},cookie,csrf);assert.equal(change.status,200);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device});assert.equal(check.status,403);assert.equal(check.data.error,'revoked');
 change=await post('/admin/api/licenses/'+create.data.id+'/restore',{},cookie,csrf);assert.equal(change.status,200);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device});assert.equal(check.status,200);
 const oldExpires=create.data.expires_at;
 change=await post('/admin/api/licenses/'+create.data.id+'/renew',{days:7},cookie,csrf);assert.equal(change.status,200);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device});assert.equal(check.data.expires_at,oldExpires+7*86400);
 change=await post('/admin/api/licenses/'+create.data.id+'/reset-device',{},cookie,csrf);assert.equal(change.status,200);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device});assert.equal(check.status,401);
 activate=await post('/api/v1/activate',{key,device_code:device2});assert.equal(activate.status,200);
 // Old expiration after application reinstallation does not restart.
 let reactivated=await post('/api/v1/activate',{key,device_code:device2});assert.equal(reactivated.status,200);
 assert.equal(reactivated.data.expires_at,oldExpires+7*86400);
 check=await post('/api/v1/check',{token:activate.data.token,device_code:device2});assert.equal(check.status,401);
 const all=await get('/admin/api/licenses',cookie);assert.equal(all.status,200);const listing=JSON.parse(all.body);assert.equal(listing.licenses.length,1);assert.equal(listing.licenses[0].note,'Prueba');
 assert.equal(listing.licenses[0].key,undefined);
 assert.ok((JSON.parse((await get('/admin/api/audit',cookie)).body)).events.length>=5);
 // Expiration checked against server time.
 db.prepare('UPDATE licenses SET expires_at=? WHERE id=?').run(1,create.data.id);
 check=await post('/api/v1/check',{token:reactivated.data.token,device_code:device2});assert.equal(check.status,403);assert.equal(check.data.error,'expired');
});

test('CSRF check prevents non-origin POSTs',async()=>{
 const x=await post('/admin/api/licenses',{plan:'1D'});assert.equal(x.status,401);
});

test('filtros del panel, estadísticas y paginación sobre D1',async()=>{
  const time=Math.floor(Date.now()/1000);
  const insert=db.prepare('INSERT INTO licenses (id,key_hash,plan,status,created_at,expires_at,device_code,note) VALUES (?,?,?,?,?,?,?,?)');
  for(let i=0;i<63;i++){
    const revoked=i>=58;
    const expired=i>=55&&i<58;
    insert.run('00000000-1111-4111-8111-'+String(i).padStart(12,'0'),'test-hash-'+i,'7D',revoked?'revoked':'active',time+i,
      expired?time-100:time+5*86400,i%2===0?'C'.repeat(32):null,'CLIENTE_PRUEBA_'+i);
  }
  const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const x=JSON.parse((await get('/admin/api/licenses?q=CLIENTE_PRUEBA&plan=7D&page=1',cookie)).body);
  assert.equal(x.pagination.matched,63);
  assert.equal(x.licenses.length,50);
  assert.equal(x.pagination.pages,2);
  const p2=JSON.parse((await get('/admin/api/licenses?q=CLIENTE_PRUEBA&plan=7D&page=2',cookie)).body);
  assert.equal(p2.licenses.length,13);
  const revoked=JSON.parse((await get('/admin/api/licenses?q=CLIENTE_PRUEBA&status=revoked',cookie)).body);
  assert.equal(revoked.pagination.matched,5);
  const expired=JSON.parse((await get('/admin/api/licenses?q=CLIENTE_PRUEBA&status=expired',cookie)).body);
  assert.equal(expired.pagination.matched,3);
  const expiring=JSON.parse((await get('/admin/api/licenses?q=CLIENTE_PRUEBA&status=expiring',cookie)).body);
  assert.equal(expiring.pagination.matched,55);
  assert.equal(expiring.expiring,55);
  const bad=await get('/admin/api/licenses?status=wrong',cookie);
  assert.equal(bad.status,400);
});


test('Copiar KEY cifrada, proteger claves antiguas y eliminación definitiva', async()=>{
  const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const panel=await get('/admin',cookie);
  const csrf=panel.body.match(/const csrf="([^"]+)"/)[1];
  const made=await post('/admin/api/licenses',{plan:'7D',note:'Eliminar Cliente'},cookie,csrf);
  assert.equal(made.status,201);
  const id=made.data.id,key=made.data.key;
  const stored=db.prepare('SELECT key_hash,key_encrypted FROM licenses WHERE id=?').get(id);
  assert.ok(stored.key_encrypted.startsWith('v1.'));
  assert.equal(stored.key_encrypted.includes(key),false);
  let unauthorized=await get('/admin/api/licenses/'+id+'/key');
  assert.equal(unauthorized.status,401);
  unauthorized=await get('/admin/api/licenses/'+id+'/key',cookie);
  assert.equal(unauthorized.status,403);
  const result=await worker.fetch(new Request(base+'/admin/api/licenses/'+id+'/key',{headers:{cookie,'x-csrf-token':csrf}}),env);
  assert.equal(result.status,200);assert.equal((await result.json()).key,key);
  const listing=JSON.parse((await get('/admin/api/licenses?q=Eliminar%20Cliente',cookie)).body).licenses.find(x=>x.id===id);
  assert.equal(listing.key_available,true);assert.equal(listing.key,undefined);assert.equal(listing.key_encrypted,undefined);
  const legacyID='00000000-aaaa-4aaa-8aaa-000000000999';
  db.prepare('INSERT INTO licenses (id,key_hash,plan,created_at,expires_at) VALUES (?,?,?,?,?)').run(legacyID,'legacyhash-test','1D',1,2);
  const legacyRes=await worker.fetch(new Request(base+'/admin/api/licenses/'+legacyID+'/key',{headers:{cookie,'x-csrf-token':csrf}}),env);
  assert.equal(legacyRes.status,409);assert.equal((await legacyRes.json()).error,'key_not_recoverable');
  const originalLegacyKey='BX-'+('ABCD-'.repeat(7))+'ABCD';
  const existingKeyHash=db.prepare('SELECT key_hash FROM licenses WHERE id=?').get(legacyID).key_hash;
  // A hash-only existing license can be recovered only by matching its known KEY.
  // Use a distinct seeded legacy row with a valid digest, not a random text value.
  const importedID='00000000-bbbb-4bbb-8bbb-000000000999';
  const seeded=await post('/admin/api/licenses',{plan:'1D',note:'Recover prior'},cookie,csrf);
  assert.equal(seeded.status,201);
  const seededHash=db.prepare('SELECT key_hash FROM licenses WHERE id=?').get(seeded.data.id).key_hash;
  db.prepare('INSERT INTO licenses (id,key_hash,plan,created_at,expires_at) VALUES (?,?,?,?,?)').run(importedID,seededHash+'-changed','1D',1,2);
  let importResult=await post('/admin/api/licenses/'+importedID+'/store-key',{key:seeded.data.key},cookie,csrf);
  assert.equal(importResult.status,403);
  // Remove the temporary license before moving its unique hash to the legacy row.
  db.prepare('DELETE FROM licenses WHERE id=?').run(seeded.data.id);
  db.prepare('UPDATE licenses SET key_hash=? WHERE id=?').run(seededHash,importedID);
  importResult=await post('/admin/api/licenses/'+importedID+'/store-key',{key:seeded.data.key},cookie,csrf);
  assert.equal(importResult.status,200);
  const restoredCopy=await worker.fetch(new Request(base+'/admin/api/licenses/'+importedID+'/key',{headers:{cookie,'x-csrf-token':csrf}}),env);
  assert.equal((await restoredCopy.json()).key,seeded.data.key);

  const device='D'.repeat(32);
  let activated=await post('/api/v1/activate',{key,device_code:device});assert.equal(activated.status,200);
  const before=await worker.fetch(new Request(base+'/admin/api/licenses/'+id,{method:'DELETE',headers:{cookie,origin:base,'x-csrf-token':'wrong'}}),env);
  assert.equal(before.status,403);
  const deleted=await worker.fetch(new Request(base+'/admin/api/licenses/'+id,{method:'DELETE',headers:{cookie,origin:base,'x-csrf-token':csrf}}),env);
  assert.equal(deleted.status,200);assert.equal((await deleted.json()).deleted,true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM licenses WHERE id=?').get(id).n,0);
  const check=await post('/api/v1/check',{token:activated.data.token,device_code:device});
  assert.equal(check.status,401);
  const reactivation=await post('/api/v1/activate',{key,device_code:device});
  assert.equal(reactivation.status,401);
  const repeated=await worker.fetch(new Request(base+'/admin/api/licenses/'+id,{method:'DELETE',headers:{cookie,origin:base,'x-csrf-token':csrf}}),env);
  assert.equal(repeated.status,404);
  const audits=JSON.parse((await get('/admin/api/audit',cookie)).body).events;
  assert.ok(audits.some(x=>x.action==='delete'&&x.license_id===id));
});


test('Una KEY puede ocupar varios teléfonos y cada uno conserva su sesión',async()=>{
 const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const csrf=(await get('/admin',cookie)).body.match(/const csrf="([^"]+)"/)[1];
 const made=await post('/admin/api/licenses',{plan:'30D',max_devices:3,note:'Familia de tres'},cookie,csrf);
 assert.equal(made.status,201,JSON.stringify(made.data));
 assert.equal(made.data.max_devices,3);
 const devices=['E','F','1','2'].map(c=>c.repeat(32));
 const activated=[];
 for(const dev of devices.slice(0,3)){
   const x=await post('/api/v1/activate',{key:made.data.key,device_code:dev});
   assert.equal(x.status,200,JSON.stringify(x.data));activated.push(x.data.token);
 }
 const full=await post('/api/v1/activate',{key:made.data.key,device_code:devices[3]});
 assert.equal(full.status,403);assert.equal(full.data.error,'device_limit_reached');
 for(let i=0;i<3;i++){
   const x=await post('/api/v1/check',{device_code:devices[i],token:activated[i]});
   assert.equal(x.status,200,JSON.stringify(x.data));
 }
 const replaceSame=await post('/api/v1/activate',{key:made.data.key,device_code:devices[1]});
 assert.equal(replaceSame.status,200);
 assert.equal((await post('/api/v1/check',{device_code:devices[0],token:activated[0]})).status,200);
 assert.equal((await post('/api/v1/check',{device_code:devices[1],token:activated[1]})).status,401);
 const list=JSON.parse((await get('/admin/api/licenses?q=Familia%20de%20tres',cookie)).body).licenses.find(x=>x.id===made.data.id);
 assert.equal(list.device_count,3);assert.equal(list.max_devices,3);
 const devs=JSON.parse((await get('/admin/api/licenses/'+made.data.id+'/devices',cookie)).body);
 assert.equal(devs.devices.length,3);
 // Cannot reduce to fewer slots than currently occupied.
 let change=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:1},cookie,csrf);
 assert.equal(change.status,409);assert.equal(change.data.error,'limit_below_used');
 // A single device is freed while other phone sessions keep working.
 const removed=await worker.fetch(new Request(base+'/admin/api/licenses/'+made.data.id+'/devices/'+devices[2],{
   method:'DELETE',headers:{cookie,origin:base,'x-csrf-token':csrf}
 }),env);
 assert.equal(removed.status,200);
 assert.equal((await post('/api/v1/check',{device_code:devices[2],token:activated[2]})).status,401);
 assert.equal((await post('/api/v1/check',{device_code:devices[0],token:activated[0]})).status,200);
 const fourth=await post('/api/v1/activate',{key:made.data.key,device_code:devices[3]});
 assert.equal(fourth.status,200);
 change=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:3},cookie,csrf);assert.equal(change.status,200);
 change=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:0},cookie,csrf);assert.equal(change.status,200);
 const wrong=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:100},cookie,csrf);assert.equal(wrong.status,400);
 const reset=await post('/admin/api/licenses/'+made.data.id+'/reset-device',{},cookie,csrf);assert.equal(reset.status,200);
 assert.equal((await post('/api/v1/check',{device_code:devices[3],token:fourth.data.token})).status,401);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM license_devices WHERE license_id=?').get(made.data.id).n,0);
});

test('Migración conserva sesiones de licencias antiguas y las mantiene en un teléfono',async()=>{
 const d=new DatabaseSync(':memory:');
 d.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
 d.exec(readFileSync(new URL('../migrations/0002_encrypted_key_backup.sql',import.meta.url),'utf8'));
 const id='aaaaaaaa-1111-4111-8111-aaaaaaaabbbb',device='9'.repeat(32),token='S'.repeat(50);
 d.prepare('INSERT INTO licenses (id,key_hash,plan,created_at,device_code,activated_at,session_hash) VALUES (?,?,?,?,?,?,?)').run(id,'legacy-hash','1D',1,device,2,token);
 d.exec(readFileSync(new URL('../migrations/0003_multi_device.sql',import.meta.url),'utf8'));
 const old=d.prepare('SELECT * FROM license_devices WHERE license_id=?').get(id);
 assert.equal(old.device_code,device);assert.equal(old.session_hash,token);
 assert.equal(d.prepare('SELECT max_devices FROM licenses WHERE id=?').get(id).max_devices,1);
 d.close();
});


test('PRO 2.3: solo 1, 2, 3 o ilimitados, ilimitados tienen sesiones independientes', async()=>{
 const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const csrf=(await get('/admin',cookie)).body.match(/const csrf="([^"]+)"/)[1];
 const panel=(await get('/admin',cookie)).body;
 assert.match(panel,/<option value="0">♾ Ilimitados<\/option>/);
 for(const invalid of [4,5,10,20,100,-1,1.5]){
   const bad=await post('/admin/api/licenses',{plan:'1D',max_devices:invalid},cookie,csrf);
   assert.equal(bad.status,400,'rejected '+invalid);
 }
 const made=await post('/admin/api/licenses',{plan:'30D',max_devices:0,note:'Ilimitada de prueba'},cookie,csrf);
 assert.equal(made.status,201,JSON.stringify(made.data));
 assert.equal(made.data.max_devices,0);
 const saved=db.prepare('SELECT max_devices,unlimited_devices FROM licenses WHERE id=?').get(made.data.id);
 assert.equal(saved.unlimited_devices,1);assert.equal(saved.max_devices,20);
 // Reset test-global IP throttle; only test per-KEY device count here.
 db.prepare("DELETE FROM rate_limits WHERE endpoint='activate'").run();
 const tokens=[];
 for(let i=0;i<25;i++){
   const c=(i.toString(16).toUpperCase().padStart(2,'0')).repeat(16);
   const activated=await post('/api/v1/activate',{key:made.data.key,device_code:c});
   assert.equal(activated.status,200,'phone '+(i+1)+' '+JSON.stringify(activated.data));
   tokens.push({device:c,token:activated.data.token});
 }
 const listing=JSON.parse((await get('/admin/api/licenses?q=Ilimitada%20de%20prueba',cookie)).body).licenses.find(x=>x.id===made.data.id);
 assert.equal(listing.device_count,25);assert.equal(listing.max_devices,0);
 for(let i of [0,12,24]){const x=await post('/api/v1/check',{device_code:tokens[i].device,token:tokens[i].token});assert.equal(x.status,200);}
 let changed=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:3},cookie,csrf);
 assert.equal(changed.status,409);assert.equal(changed.data.error,'limit_below_used');
 changed=await post('/admin/api/licenses/'+made.data.id+'/device-limit',{max_devices:4},cookie,csrf);
 assert.equal(changed.status,400);
 db.prepare("DELETE FROM rate_limits WHERE endpoint='activate'").run();
 const second=await post('/admin/api/licenses',{plan:'7D',max_devices:2},cookie,csrf);
 assert.equal(second.status,201);assert.equal(second.data.max_devices,2);
 const a=await post('/api/v1/activate',{key:second.data.key,device_code:'B'.repeat(32)});
 const b=await post('/api/v1/activate',{key:second.data.key,device_code:'C'.repeat(32)});
 const c=await post('/api/v1/activate',{key:second.data.key,device_code:'D'.repeat(32)});
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(c.status,403);
 const limit=await post('/admin/api/licenses/'+second.data.id+'/device-limit',{max_devices:0},cookie,csrf);
 assert.equal(limit.status,200);
 const after=await post('/api/v1/activate',{key:second.data.key,device_code:'D'.repeat(32)});
 assert.equal(after.status,200);
 // Unlimited licenses still honor revocation.
 await post('/admin/api/licenses/'+made.data.id+'/revoke',{},cookie,csrf);
 const revoked=await post('/api/v1/check',{device_code:tokens[0].device,token:tokens[0].token});
 assert.equal(revoked.status,403);
});

test('PRO 2.3 migration preserves previous 4–20 phone plans and defaults to finite',()=>{
 const d=new DatabaseSync(':memory:');
 for(let n=1;n<=3;n++)d.exec(readFileSync(new URL('../migrations/000'+n+(['_init','_encrypted_key_backup','_multi_device'][n-1])+'.sql',import.meta.url),'utf8'));
 d.prepare('INSERT INTO licenses (id,key_hash,plan,created_at,max_devices) VALUES (?,?,?,?,?)').run('99999999-9999-4999-8999-999999999999','old-hash','30D',1,20);
 d.exec(readFileSync(new URL('../migrations/0004_unlimited_devices.sql',import.meta.url),'utf8'));
 const row=d.prepare('SELECT max_devices,unlimited_devices FROM licenses').get();
 assert.equal(row.max_devices,20);assert.equal(row.unlimited_devices,0);
 d.close();
});

test('PRO 2.4 KEY personalizada por horas o combinacion de dias y horas',async()=>{
  const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const panel=await get('/admin',cookie);
  const csrf=panel.body.match(/const csrf="([^"]+)"/)[1];
  assert.match(panel.body,/Personalizado: días y horas/);
  for(const [days,hours,slots] of [[0,1,1],[2,12,3],[40,23,0],[36500,23,2]]){
    const created=await post('/admin/api/licenses',{plan:'CUSTOM',days,hours,max_devices:slots,note:'Duracion personalizada'},cookie,csrf);
    assert.equal(created.status,201,JSON.stringify(created.data));
    assert.equal(created.data.plan,'CUSTOM');
    assert.equal(created.data.custom_duration_hours,days*24+hours);
    const row=db.prepare('SELECT * FROM licenses WHERE id=?').get(created.data.id);
    assert.equal(row.plan,'1D'); // CHECK en esquema previo: marcador interno de compatibilidad
    assert.equal(row.custom_duration_hours,days*24+hours);
    assert.equal(row.expires_at-row.created_at,days*86400+hours*3600);
    const activated=await post('/api/v1/activate',{key:created.data.key,device_code:'E'.repeat(32)});
    assert.equal(activated.status,200,JSON.stringify(activated.data));
    assert.equal(activated.data.plan,'CUSTOM');
    assert.equal(activated.data.expires_at,created.data.expires_at);
    const checked=await post('/api/v1/check',{token:activated.data.token,device_code:'E'.repeat(32)});
    assert.equal(checked.status,200);assert.equal(checked.data.plan,'CUSTOM');
  }
  const filtered=JSON.parse((await get('/admin/api/licenses?plan=CUSTOM',cookie)).body);
  assert.equal(filtered.ok,true);
  assert.ok(filtered.licenses.every(x=>x.plan==='CUSTOM'));
  assert.ok(filtered.licenses.some(x=>x.custom_duration_hours===1));
  const fixed=JSON.parse((await get('/admin/api/licenses?plan=1D',cookie)).body);
  assert.ok(fixed.licenses.every(x=>x.plan==='1D'));
});

test('PRO 2.4 valida duraciones y renueva en dias y horas sin reiniciar la KEY',async()=>{
  const login=await post('/admin/login',{password:env.ADMIN_PASSWORD});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const csrf=(await get('/admin',cookie)).body.match(/const csrf="([^"]+)"/)[1];
  for(const payload of [
    {plan:'CUSTOM',days:0,hours:0}, {plan:'CUSTOM',days:-1,hours:5},
    {plan:'CUSTOM',days:1.25,hours:0}, {plan:'CUSTOM',days:3,hours:24},
    {plan:'CUSTOM',days:36501,hours:0}, {plan:'CUSTOM',days:1},
    {plan:'CUSTOM',days:'1',hours:1}, {plan:'CUSTOM',days:1,hours:0.5},
  ]){
    const response=await post('/admin/api/licenses',payload,cookie,csrf);
    assert.equal(response.status,400,JSON.stringify(payload));
    assert.equal(response.data.error,'invalid_custom_duration');
  }
  const created=await post('/admin/api/licenses',{plan:'CUSTOM',days:1,hours:5},cookie,csrf);
  assert.equal(created.status,201);
  const old=created.data.expires_at;
  let response=await post('/admin/api/licenses/'+created.data.id+'/renew',{days:0,hours:4},cookie,csrf);
  assert.equal(response.status,200,JSON.stringify(response.data));
  assert.equal(db.prepare('SELECT expires_at FROM licenses WHERE id=?').get(created.data.id).expires_at,old+4*3600);
  response=await post('/admin/api/licenses/'+created.data.id+'/renew',{days:2,hours:12},cookie,csrf);
  assert.equal(response.status,200);
  assert.equal(db.prepare('SELECT expires_at FROM licenses WHERE id=?').get(created.data.id).expires_at,old+4*3600+2*86400+12*3600);
  for(const payload of [{days:0,hours:0},{days:4,hours:24},{days:0,hours:1.2},{days:-1,hours:1}]){
    response=await post('/admin/api/licenses/'+created.data.id+'/renew',payload,cookie,csrf);
    assert.equal(response.status,400,JSON.stringify(payload));
  }
  const life=await post('/admin/api/licenses',{plan:'LIFETIME'},cookie,csrf);
  assert.equal(life.status,201);
  const noRenew=await post('/admin/api/licenses/'+life.data.id+'/renew',{days:0,hours:1},cookie,csrf);
  assert.equal(noRenew.status,400); assert.equal(noRenew.data.error,'lifetime_has_no_expiry');
});

test('PRO 2.4 migracion de duracion personalizada preserva KEYs y dispositivos',()=>{
  const d=new DatabaseSync(':memory:');
  for(const n of [1,2,3,4]){
    const name={1:'0001_init.sql',2:'0002_encrypted_key_backup.sql',3:'0003_multi_device.sql',4:'0004_unlimited_devices.sql'}[n];
    d.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
  }
  const id='11111111-2222-4333-8444-555555555555', device='B'.repeat(32);
  d.prepare('INSERT INTO licenses (id,key_hash,plan,created_at,expires_at,max_devices,unlimited_devices) VALUES (?,?,?,?,?,?,?)')
    .run(id,'old-key-hash','30D',1000,1000+30*86400,20,1);
  d.prepare('INSERT INTO license_devices (license_id,device_code,activated_at) VALUES (?,?,?)').run(id,device,1010);
  d.exec(readFileSync(new URL('../migrations/0005_custom_duration_hours.sql',import.meta.url),'utf8'));
  const old=d.prepare('SELECT * FROM licenses WHERE id=?').get(id);
  assert.equal(old.plan,'30D'); assert.equal(old.expires_at,1000+30*86400);
  assert.equal(old.custom_duration_hours,null); assert.equal(old.unlimited_devices,1);
  assert.equal(d.prepare('SELECT count(*) AS total FROM license_devices WHERE license_id=?').get(id).total,1);
  d.close();
});
