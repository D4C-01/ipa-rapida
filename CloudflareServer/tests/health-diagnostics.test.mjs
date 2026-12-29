import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
const base='https://darkrest-api-v2.example.workers.dev';
test('Health indicates missing secrets without revealing their values', async () => {
  const res=await worker.fetch(new Request(base+'/health'),{DB:{}});
  assert.equal(res.status,503);
  const data=await res.json();
  assert.equal(data.status,'configuration_incomplete');
  assert.deepEqual(data.missing,['ADMIN_PASSWORD','SESSION_SECRET','LICENSE_PEPPER']);
  assert.equal(JSON.stringify(data).includes('secret-example'),false);
});
test('Health points to missing D1 binding', async () => {
  const env={ADMIN_PASSWORD:'secret-example',SESSION_SECRET:'x'.repeat(64),LICENSE_PEPPER:'y'.repeat(64)};
  const res=await worker.fetch(new Request(base+'/health'),env);
  assert.equal(res.status,503);
  assert.equal((await res.json()).missing[0],'DB');
});
test('Health returns pending migrations if schema is not ready', async () => {
  const env={DB:{prepare:()=>({first:async()=>null})},ADMIN_PASSWORD:'p',SESSION_SECRET:'s'.repeat(64),LICENSE_PEPPER:'x'.repeat(64)};
  const res=await worker.fetch(new Request(base+'/health'),env);
  assert.equal(res.status,503);
  assert.equal((await res.json()).status,'migrations_pending');
});
test('Health is ready when Worker and DB are ready', async () => {
  const env={DB:{prepare:(sql)=>({first:async()=>({name:'licenses'}),all:async()=>({results:sql.includes('sqlite_master')?[{name:'licenses'},{name:'audit_events'},{name:'colaboradores'}]:sql.includes('PRAGMA table_info(colaboradores)')?['id','username','password_salt','password_hash','active','session_version','quota','max_days','max_devices','allow_lifetime','created_at'].map(name=>({name})):[{name:'colaborador_id'}]})})},ADMIN_PASSWORD:'p',SESSION_SECRET:'s'.repeat(64),LICENSE_PEPPER:'x'.repeat(64)};
  const res=await worker.fetch(new Request(base+'/health'),env);
  assert.equal(res.status,200);
  assert.equal((await res.json()).status,'ready');
});
test('Home page gives setup instructions if secrets missing', async () => {
  const res=await worker.fetch(new Request(base+'/'),{});
  assert.equal(res.status,200);
  assert.match(await res.text(),/Servidor pendiente de configurar/);
});
