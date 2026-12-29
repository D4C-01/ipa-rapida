import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import worker from '../src/index.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;

const origin='https://darkrest-api-v2.example.test';
const db=new DatabaseSync(':memory:');
for(const n of ['0001_init','0002_encrypted_key_backup','0003_multi_device','0004_unlimited_devices','0005_custom_duration_hours'])
  db.exec(readFileSync(new URL(`../migrations/${n}.sql`,import.meta.url),'utf8'));
const prepare=(sql,args=[])=>({
  bind(...v){return prepare(sql,v)},
  async first(){return db.prepare(sql).get(...args)||null},
  async all(){return {results:db.prepare(sql).all(...args)}},
  async run(){return db.prepare(sql).run(...args)}
});
const env={DB:{prepare},ADMIN_PASSWORD:'test-owner-password',SESSION_SECRET:'s'.repeat(64),LICENSE_PEPPER:'p'.repeat(64)};
async function req(path,method='GET',payload,cookie='',csrf=''){
  const headers={...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(method!=='GET'?{origin,'content-type':'application/json'}:{})};
  const res=await worker.fetch(new Request(origin+path,{method,headers,body:payload?JSON.stringify(payload):undefined}),env);
  const content=await res.text();let body;try{body=JSON.parse(content)}catch{body=content}
  return {status:res.status,body,cookie:res.headers.get('set-cookie')?.split(';')[0]};
}

test('D1 sin 0008: falla claramente, tras migrar permite crear usuarios sin tocar KEYs',async()=>{
  let r=await req('/health');assert.equal(r.status,503);assert.equal(r.body.feature,'colaboradores');
  assert.ok(r.body.missing.includes('colaboradores'));
  assert.ok(r.body.missing.includes('licenses.colaborador_id'));
  const login=await req('/admin/login','POST',{password:env.ADMIN_PASSWORD});assert.equal(login.status,200);
  const page=await req('/admin/colaboradores','GET',undefined,login.cookie);
  const csrf=page.body.match(/const csrf="([^"]+)"/)[1];
  const payload={username:'colaborador_test',password:'long-secure-password-12345',quota:10,max_days:30,max_devices:1,allow_lifetime:false};
  r=await req('/admin/api/colaboradores','POST',payload,login.cookie,csrf);
  assert.equal(r.status,503);assert.equal(r.body.error,'colaboradores_migracion_pendiente');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM licenses").get().n,0);
  db.exec(readFileSync(new URL('../migrations/0008_colaboradores.sql',import.meta.url),'utf8'));
  r=await req('/health');assert.equal(r.status,200);assert.equal(r.body.status,'ready');
  r=await req('/admin/api/colaboradores','POST',payload,login.cookie,csrf);
  assert.equal(r.status,201,JSON.stringify(r.body));
  assert.equal(db.prepare('SELECT username FROM colaboradores').get().username,payload.username);
  r=await req('/admin/api/colaboradores/diagnostico','GET',undefined,login.cookie);
  assert.equal(r.status,200);assert.equal(r.body.status,'ready');
});
