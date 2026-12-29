import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import worker from '../src/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const d=new DatabaseSync(':memory:');
for(const n of ['0001_init','0002_encrypted_key_backup','0003_multi_device','0004_unlimited_devices','0005_custom_duration_hours','0008_colaboradores'])
 d.exec(readFileSync(new URL(`../migrations/${n}.sql`,import.meta.url),'utf8'));
const prep=(sql,args=[])=>({bind(...v){return prep(sql,v)},async first(){return d.prepare(sql).get(...args)||null},async all(){return {results:d.prepare(sql).all(...args)}},async run(){return d.prepare(sql).run(...args)}});
const env={DB:{prepare:prep},ADMIN_PASSWORD:'owner_password_1234',SESSION_SECRET:'a'.repeat(64),LICENSE_PEPPER:'b'.repeat(64)};
const origin='https://darkrest-api-v2.example.test';
async function request(path,method='GET',payload,auth='',csrf='',customOrigin=origin){
 const headers={...(auth?{cookie:auth}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method!=='GET'?{'content-type':'application/json','origin':customOrigin}:{})};
 const result=await worker.fetch(new Request(origin+path,{method,headers,body:payload===undefined?undefined:JSON.stringify(payload)}),env);
 let body;const text=await result.text();try{body=JSON.parse(text)}catch{body=text}
 return {status:result.status,body,cookie:result.headers.get('set-cookie')?.split(';')[0]||'',headers:result.headers};
}
const adminLogin=async()=>{const r=await request('/admin/login','POST',{password:env.ADMIN_PASSWORD});assert.equal(r.status,200);const page=await request('/admin/colaboradores','GET',undefined,r.cookie);assert.equal(page.status,200);assert.match(page.body,/Nuevo colaborador/);const csrf=page.body.match(/const csrf="([^"]+)"/)[1];return {cookie:r.cookie,csrf};};
const createUser=async(admin,username,quota=2,extra={})=>request('/admin/api/colaboradores','POST',{
 username,password:username+'-super-secure-password-123',quota,max_days:30,max_devices:1,allow_lifetime:false,...extra},admin.cookie,admin.csrf);
const collabLogin=async(username)=>{const r=await request('/colaboradores/login','POST',{username,password:username+'-super-secure-password-123'});assert.equal(r.status,200,JSON.stringify(r.body));const page=await request('/colaboradores','GET',undefined,r.cookie);assert.equal(page.status,200);assert.match(page.body,/Mis licencias/);const csrf=page.body.match(/const csrf="([^"]+)"/)[1];return {cookie:r.cookie,csrf};};

test('Colaboradores: propietario concede acceso, cupos seguros y aislamiento por cuenta', async()=>{
 const adm=await adminLogin();
 assert.equal((await request('/admin/api/colaboradores')).status,401);
 assert.equal((await request('/admin/api/colaboradores','POST',{},adm.cookie)).status,403);
 let u=await createUser(adm,'ventas_uno');assert.equal(u.status,201,JSON.stringify(u.body));
 const oneID=u.body.id;
 u=await createUser(adm,'ventas_dos',2,{max_days:7,max_devices:2});assert.equal(u.status,201,JSON.stringify(u.body));
 assert.equal((await createUser(adm,'ventas_uno')).status,409);
 const accounts=await request('/admin/api/colaboradores','GET',undefined,adm.cookie);
 assert.equal(accounts.body.users.length,2);assert.equal(accounts.body.users[0].password_hash,undefined);
 assert.equal((await request('/colaboradores/api/licenses','GET')).status,401);
 assert.equal((await request('/colaboradores/login','POST',{username:'ventas_uno',password:'wrong_password_1234'})).status,401);
 const a=await collabLogin('ventas_uno'),b=await collabLogin('ventas_dos');
 assert.equal((await request('/admin/api/licenses','GET',undefined,a.cookie)).status,401);
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'7D'},a.cookie)).status,403);
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'LIFETIME',max_devices:1},a.cookie,a.csrf)).status,403);
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'90D',max_devices:1},a.cookie,a.csrf)).status,403);
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'1D',max_devices:2},a.cookie,a.csrf)).status,403);
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'1D',max_devices:1},a.cookie,a.csrf,'https://evil.test')).status,403);
 let key=await request('/colaboradores/api/licenses','POST',{plan:'7D',max_devices:1,note:'Cliente mío'},a.cookie,a.csrf);
 assert.equal(key.status,201,JSON.stringify(key.body));
 const first=key.body;
 assert.match(first.key,/^BX-/);
 let activated=await request('/api/v1/activate','POST',{key:first.key,device_code:'A'.repeat(32)});
 assert.equal(activated.status,200,JSON.stringify(activated.body));
 assert.equal((await request('/colaboradores/api/licenses/'+first.id+'/key','GET',undefined,b.cookie,b.csrf)).status,404);
 assert.equal((await request('/colaboradores/api/licenses/'+first.id+'/key','GET',undefined,a.cookie)).status,403);
 assert.equal((await request('/colaboradores/api/licenses/'+first.id+'/key','GET',undefined,a.cookie,a.csrf)).body.key,first.key);
 let second=await request('/colaboradores/api/licenses','POST',{plan:'30D',max_devices:1},a.cookie,a.csrf);
 assert.equal(second.status,201,JSON.stringify(second.body));
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'1D',max_devices:1},a.cookie,a.csrf)).status,403);
 assert.equal((await request('/colaboradores/api/licenses','GET',undefined,a.cookie)).body.licenses.length,2);
 assert.equal((await request('/colaboradores/api/licenses','GET',undefined,b.cookie)).body.licenses.length,0);
 const limited=await request('/admin/api/colaboradores/'+oneID,'PATCH',{quota:1,max_days:30,max_devices:1,allow_lifetime:false},adm.cookie,adm.csrf);
 assert.equal(limited.status,409);
 const suspended=await request('/admin/api/colaboradores/'+oneID,'PATCH',{active:false},adm.cookie,adm.csrf);
 assert.equal(suspended.status,200);
 assert.equal((await request('/colaboradores/api/me','GET',undefined,a.cookie)).status,401);
 assert.equal((await request('/colaboradores/login','POST',{username:'ventas_uno',password:'ventas_uno-super-secure-password-123'})).status,401);
 assert.equal((await request('/api/v1/check','POST',{device_code:'A'.repeat(32),token:activated.body.token})).status,200);
 const enabled=await request('/admin/api/colaboradores/'+oneID,'PATCH',{active:true},adm.cookie,adm.csrf);
 assert.equal(enabled.status,200);
 const newSession=await collabLogin('ventas_uno');
 assert.equal((await request('/colaboradores/api/licenses','POST',{plan:'7D',max_devices:1},newSession.cookie,newSession.csrf)).status,403);
 const changed=await request('/admin/api/colaboradores/'+oneID+'/password','POST',{password:'ANOTHER-STRONG-PASSWORD-12345'},adm.cookie,adm.csrf);
 assert.equal(changed.status,200);
 assert.equal((await request('/colaboradores/api/me','GET',undefined,newSession.cookie)).status,401);
 assert.equal((await request('/colaboradores/login','POST',{username:'ventas_uno',password:'ventas_uno-super-secure-password-123'})).status,401);
 const updated=await request('/admin/api/colaboradores/'+oneID,'PATCH',{quota:3,max_days:30,max_devices:1,allow_lifetime:true},adm.cookie,adm.csrf);
 assert.equal(updated.status,200);
 const relog=await request('/colaboradores/login','POST',{username:'ventas_uno',password:'ANOTHER-STRONG-PASSWORD-12345'});
 assert.equal(relog.status,200,JSON.stringify(relog.body));
 const html=await request('/colaboradores','GET',undefined,relog.cookie);
 const csrf=html.body.match(/const csrf="([^"]+)"/)[1];
 key=await request('/colaboradores/api/licenses','POST',{plan:'LIFETIME',max_devices:1},relog.cookie,csrf);
 assert.equal(key.status,201,JSON.stringify(key.body));
 assert.equal(key.body.expires_at,null);
});


test('Colaboradores: el propietario elige cualquier contraseña no vacía de hasta 128 caracteres', async()=>{
 const admin=await adminLogin();
 // Aislar el contador del test anterior sin desactivar el rate-limit en producción.
 d.prepare("DELETE FROM rate_limits WHERE endpoint='collaborator-login'").run();
 // Esta prueba usa el mismo flujo real de creación, login y recuperación.
 const user='clave_corta';
 const shortPassword='7';
 const created=await createUser(admin,user,3,{password:shortPassword});
 assert.equal(created.status,201,JSON.stringify(created.body));
 const login=await request('/colaboradores/login','POST',{username:user,password:shortPassword});
 assert.equal(login.status,200,JSON.stringify(login.body));
 assert.equal((await createUser(admin,'clave_vacia',2,{password:''})).body.error,'invalid_collaborator_data');
 assert.equal((await createUser(admin,'clave_muy_larga',2,{password:'x'.repeat(129)})).body.error,'invalid_collaborator_data');
 const changed=await request('/admin/api/colaboradores/'+created.body.id+'/password','POST',{password:'abc'},admin.cookie,admin.csrf);
 assert.equal(changed.status,200,JSON.stringify(changed.body));
 assert.equal((await request('/colaboradores/login','POST',{username:user,password:shortPassword})).status,401);
 assert.equal((await request('/colaboradores/login','POST',{username:user,password:'abc'})).status,200);
 const emptyReset=await request('/admin/api/colaboradores/'+created.body.id+'/password','POST',{password:''},admin.cookie,admin.csrf);
 assert.equal(emptyReset.body.error,'invalid_password');
 const maxPassword='A'.repeat(128);
 const maxReset=await request('/admin/api/colaboradores/'+created.body.id+'/password','POST',{password:maxPassword},admin.cookie,admin.csrf);
 assert.equal(maxReset.status,200);
 assert.equal((await request('/colaboradores/login','POST',{username:user,password:maxPassword})).status,200);
});
