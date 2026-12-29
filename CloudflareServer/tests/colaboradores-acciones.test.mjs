import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { Script } from 'node:vm';
import worker from '../src/index.js';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const db = new DatabaseSync(':memory:');
for (const migration of ['0001_init','0002_encrypted_key_backup','0003_multi_device','0004_unlimited_devices','0005_custom_duration_hours','0008_colaboradores']) {
  db.exec(readFileSync(new URL(`../migrations/${migration}.sql`, import.meta.url),'utf8'));
}
assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
const prepare = (sql,values=[]) => ({
  bind(...args){return prepare(sql,args)},
  async first(){return db.prepare(sql).get(...values) ?? null},
  async all(){return {results:db.prepare(sql).all(...values)}},
  async run(){return db.prepare(sql).run(...values)}
});
const env={DB:{prepare}, ADMIN_PASSWORD:'test-admin-only', SESSION_SECRET:'q'.repeat(64), LICENSE_PEPPER:'r'.repeat(64)};
const origin='https://darkrest-api-v2.example.test';
async function call(path,method='GET',input,auth='',csrf='',reqOrigin=origin){
  const headers={...(auth?{cookie:auth}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method!=='GET'?{'content-type':'application/json',origin:reqOrigin}:{})};
  const resp=await worker.fetch(new Request(origin+path,{method,headers,body:input===undefined?undefined:JSON.stringify(input)}),env);
  const result=await resp.text();let body;try{body=JSON.parse(result)}catch{body=result}
  return {status:resp.status,body,cookie:resp.headers.get('set-cookie')?.split(';')[0]||''};
}
async function admin(){
 const a=await call('/admin/login','POST',{password:env.ADMIN_PASSWORD});assert.equal(a.status,200);
 const html=await call('/admin/colaboradores','GET',undefined,a.cookie);assert.equal(html.status,200);
 return {cookie:a.cookie, csrf:html.body.match(/const csrf="([^"]+)"/)[1],html:html.body};
}
async function createUser(a,username,maxDays=7){
 const c=await call('/admin/api/colaboradores','POST',{username,password:'s3cret!',quota:3,max_days:maxDays,max_devices:2,allow_lifetime:false},a.cookie,a.csrf);
 assert.equal(c.status,201,JSON.stringify(c.body));return c.body.id;
}
async function login(name){
 const l=await call('/colaboradores/login','POST',{username:name,password:'s3cret!'});assert.equal(l.status,200,JSON.stringify(l.body));
 const html=await call('/colaboradores','GET',undefined,l.cookie);assert.equal(html.status,200);
 return {cookie:l.cookie,csrf:html.body.match(/const csrf="([^"]+)"/)[1],html:html.body};
}
async function createKey(c,plan='7D'){
 const key=await call('/colaboradores/api/licenses','POST',{plan,max_devices:2},c.cookie,c.csrf);
 assert.equal(key.status,201,JSON.stringify(key.body));return key.body;
}

test('Colaboradores pueden gestionar solo sus KEYs; dueño puede eliminar colaboradores sin borrar keys',async()=>{
 const a=await admin();
 assert.match(a.html,/Eliminar colaborador/);
 const idA=await createUser(a,'colab_verde',7);
 const idB=await createUser(a,'colab_azul',90);
 const A=await login('colab_verde'),B=await login('colab_azul');
 for (const label of ['Renovar KEY','Liberar todos los teléfonos','Revocar','Copiar KEY','Eliminar KEY definitivamente'])assert.match(A.html,new RegExp(label));
 // Compilar los controladores incrustados; node --check del módulo no valida scripts HTML.
 for(const html of [a.html,A.html]){
   const script=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
   assert.ok(script);new Script(script);
 }
 const ka=await createKey(A), kb=await createKey(B,'90D');
 const prefix='/colaboradores/api/licenses/';
 // Manipulación del ID ajeno, tanto lecturas como acciones destructivas.
 assert.equal((await call(prefix+kb.id+'/key','GET',undefined,A.cookie,A.csrf)).status,404);
 for (const [suffix,method,payload] of [['renew','POST',{days:1}],['revoke','POST',{}],['reset-device','POST',{}],['','DELETE',undefined]]){
   const r=await call(prefix+kb.id+(suffix?'/'+suffix:''),method,payload,A.cookie,A.csrf);
   assert.equal(r.status,404,JSON.stringify(r.body));
 }
 // Violaciones de CSRF / origen no se procesan.
 assert.equal((await call(prefix+ka.id+'/renew','POST',{days:1},A.cookie)).status,403);
 assert.equal((await call(prefix+ka.id+'/revoke','POST',{},A.cookie,A.csrf,'https://external.example')).status,403);
 assert.equal((await call(prefix+ka.id,'DELETE',undefined,A.cookie)).status,403);
 assert.equal((await call(prefix+ka.id+'/renew','POST',{days:30},A.cookie,A.csrf)).status,403);
 assert.equal((await call(prefix+ka.id+'/renew','POST',{days:4},A.cookie,A.csrf)).status,403);
 const oldExpiry=db.prepare('SELECT expires_at FROM licenses WHERE id=?').get(ka.id).expires_at;
 const renew=await call(prefix+ka.id+'/renew','POST',{days:7},A.cookie,A.csrf);
 assert.equal(renew.status,200,JSON.stringify(renew.body));
 assert.equal(renew.body.expires_at,oldExpiry+7*86400);
 // Los dispositivos quedan desvinculados y tokens antiguos dejan de funcionar.
 const act=await call('/api/v1/activate','POST',{key:ka.key,device_code:'E'.repeat(32)});
 assert.equal(act.status,200,JSON.stringify(act.body));
 const reset=await call(prefix+ka.id+'/reset-device','POST',{},A.cookie,A.csrf);
 assert.equal(reset.status,200,JSON.stringify(reset.body));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM license_devices WHERE license_id=?').get(ka.id).n,0);
 assert.equal((await call('/api/v1/check','POST',{device_code:'E'.repeat(32),token:act.body.token})).status,401);
 // Revocar afecta la activación de esa KEY; no afecta otras.
 const revoke=await call(prefix+ka.id+'/revoke','POST',{},A.cookie,A.csrf);
 assert.equal(revoke.status,200);
 assert.equal((await call('/api/v1/activate','POST',{key:ka.key,device_code:'E'.repeat(32)})).status,403);
 assert.equal((await call(prefix+ka.id+'/renew','POST',{days:1},A.cookie,A.csrf)).status,409);
 assert.equal(db.prepare('SELECT status FROM licenses WHERE id=?').get(kb.id).status,'active');
 // Eliminar definitivamente la KEY del colaborador (con teléfono) y liberar el cupo.
 const copy=await call(prefix+ka.id+'/key','GET',undefined,A.cookie,A.csrf);
 assert.equal(copy.body.key,ka.key);
 const del=await call(prefix+ka.id,'DELETE',undefined,A.cookie,A.csrf);
 assert.equal(del.status,200,JSON.stringify(del.body));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM licenses WHERE id=?').get(ka.id).n,0);
 assert.equal((await call(prefix+ka.id+'/key','GET',undefined,A.cookie,A.csrf)).status,404);
 assert.equal((await call('/colaboradores/api/me','GET',undefined,A.cookie)).body.user.used,0);
 assert.equal((await call('/api/v1/activate','POST',{key:ka.key,device_code:'E'.repeat(32)})).status,401);
 // Dejar una KEY existente, luego borrar el colaborador: preservar KEY y revocar la sesión.
 const preserved=await createKey(A);
 assert.equal((await call('/admin/api/colaboradores/'+idA,'DELETE',undefined,a.cookie)).status,403);
 const rm=await call('/admin/api/colaboradores/'+idA,'DELETE',undefined,a.cookie,a.csrf);
 assert.equal(rm.status,200,JSON.stringify(rm.body));
 assert.equal(rm.body.licenses_preserved,true);
 const orphan=db.prepare('SELECT colaborador_id,status FROM licenses WHERE id=?').get(preserved.id);
 assert.equal(orphan.colaborador_id,null);
 assert.equal(orphan.status,'active');
 assert.equal((await call('/colaboradores/api/me','GET',undefined,A.cookie)).status,401);
 assert.equal((await call('/colaboradores/login','POST',{username:'colab_verde',password:'s3cret!'})).status,401);
 assert.equal((await call(prefix+preserved.id+'/revoke','POST',{},B.cookie,B.csrf)).status,404);
 const reread=await call('/admin/api/licenses','GET',undefined,a.cookie,a.csrf);
 assert.ok(reread.body.licenses.some(x=>x.id===preserved.id));
 assert.equal((await call('/admin/api/colaboradores/'+idA,'DELETE',undefined,a.cookie,a.csrf)).status,404);
 assert.equal(db.prepare('SELECT colaborador_id FROM licenses WHERE id=?').get(kb.id).colaborador_id,idB);
});
