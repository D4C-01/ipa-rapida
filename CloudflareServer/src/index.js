import { loginHTML, dashboardHTML } from './ui.js';
import { colaboradoresLoginHTML, colaboradoresDashboardHTML, adminColaboradoresHTML } from './colaboradores-ui.js';
import { customerPatches, adminPatches } from './cloud-patches.js';

// DARK RESET LICENSE SERVER PRO — Cloudflare Worker + D1.
// Client keys are stored as hashes for verification. New keys also have an
// AES-GCM encrypted backup that only the authenticated administrator can reveal.
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const PLAN_DAYS = { '1D':1, '7D':7, '30D':30, '90D':90, 'LIFETIME':null };
// Personalizado: dias completos + horas (precision de una hora).
// Los planes antiguos conservan su columna plan y su fecha de vencimiento.
const MAX_CUSTOM_DAYS = 36500; // Hasta 100 anos; vitalicia sigue siendo separada.
const MAX_CUSTOM_HOURS = MAX_CUSTOM_DAYS * 24 + 23;
function customHours(days,hours){
  if(typeof days!=='number'||!Number.isSafeInteger(days)||days<0||days>MAX_CUSTOM_DAYS ||
     typeof hours!=='number'||!Number.isSafeInteger(hours)||hours<0||hours>23) return null;
  const total=days*24+hours;
  return total>=1 && total<=MAX_CUSTOM_HOURS ? total:null;
}
const displayPlanOf = row => row.custom_duration_hours===null || row.custom_duration_hours===undefined ? row.plan : 'CUSTOM';
// 0 = unlimited on the administrator API; 1, 2 or 3 are new finite choices.
// Existing 4–20 device licenses keep their current quota for backward compatibility.
const DEVICE_CHOICES = [0,1,2,3];
const STORED_UNLIMITED_CAP = 20; // Legacy CHECK(1..20); bypassed by unlimited_devices=1.
const validDeviceChoice = value => Number.isInteger(value) && DEVICE_CHOICES.includes(value);
const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const json = (body, status=200, headers={}) => new Response(JSON.stringify(body), {status, headers:{...JSON_HEADERS,...headers}});
const page = (html, nonce) => new Response(html, {headers: {
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-frame-options':'DENY',
  'referrer-policy':'no-referrer', 'x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
}});
const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unbase = text => Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
const secretKey = async secret => crypto.subtle.importKey('raw', enc.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
const hmac = async (secret, message) => new Uint8Array(await crypto.subtle.sign('HMAC', await secretKey(secret), enc.encode(message)));
const digest = async (secret, message) => b64url(await hmac(secret, message));
// HKDF domain separation prevents reuse of the licensing HMAC key for encryption.
async function encryptionKey(env){
  const source=await crypto.subtle.importKey('raw',enc.encode(env.LICENSE_PEPPER),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',
    salt:enc.encode('darkrest-v2-key-backup'),
    info:enc.encode('license-key-encryption')},source,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function encryptLicenseKey(env,id,key){
  const iv=randomBytes(12);
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(id)},
    await encryptionKey(env),enc.encode(key));
  return 'v1.'+b64url(iv)+'.'+b64url(new Uint8Array(sealed));
}
async function decryptLicenseKey(env,id,stored){
  const parts=String(stored||'').split('.');
  if(parts.length!==3||parts[0]!=='v1')throw new Error('bad_key_backup');
  const decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase(parts[1]),additionalData:enc.encode(id)},
    await encryptionKey(env),unbase(parts[2]));
  return new TextDecoder().decode(decrypted);
}
const equalSafe = (a,b) => {
  const aa=enc.encode(a), bb=enc.encode(b);
  let diff=aa.length ^ bb.length;
  for(let i=0;i<Math.max(aa.length,bb.length);i++) diff |= (aa[i]||0) ^ (bb[i]||0);
  return diff===0;
};
const validDevice = x => typeof x==='string' && /^[A-F0-9]{32}$/.test(x);
const validKey = x => typeof x === 'string' && /^BX[A-Z2-7]{32}$/.test(x);
const normalizedKey = x => typeof x==='string' ? x.toUpperCase().replace(/[\s-]/g,'') : '';
const bounded = (x,max) => String(x ?? '').slice(0,max);
const validID = x => typeof x==='string' && /^[0-9a-f-]{36}$/.test(x);
function newKey() {
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits=0, value=0, out='';
  for(const b of randomBytes(20)){value=(value<<8)|b; bits+=8; while(bits>=5){out+=chars[(value>>>(bits-=5))&31];}}
  return 'BX-'+out.match(/.{1,4}/g).join('-');
}
async function limited(req, env, endpoint, max, secs) {
  const ip=req.headers.get('cf-connecting-ip') || 'unknown';
  const fingerprint=await digest(env.LICENSE_PEPPER, 'ratelimit:'+ip);
  const period=Math.floor(now()/secs);
  const row=await env.DB.prepare('INSERT INTO rate_limits (fingerprint,endpoint,period,hits) VALUES (?,?,?,1) ON CONFLICT(fingerprint,endpoint,period) DO UPDATE SET hits=hits+1 RETURNING hits').bind(fingerprint,endpoint,period).first();
  return Number(row?.hits || 0) <= max;
}
function noStoreError(code, status=400) {return json({ok:false,error:code},status);}
function expired(row, current=now()) {return row.expires_at !== null && Number(row.expires_at) < current;}
function statusOf(row,current=now()){return row.status==='revoked'?'revoked':expired(row,current)?'expired':'active';}
function publicState(row){return {ok:true,status:statusOf(row),plan:displayPlanOf(row),expires_at:row.expires_at,server_time:now()};}
const audit = (env, id, action, detail='') => env.DB.prepare('INSERT INTO audit_events (license_id,action,detail,created_at) VALUES (?,?,?,?)').bind(id,action,bounded(detail,180),now()).run();
async function readJSON(req) {
  if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Error('content_type');
  if(Number(req.headers.get('content-length')||0)>4096) throw new Error('body_large');
  const body=await req.text();
  if(body.length>4096) throw new Error('body_large');
  return JSON.parse(body);
}
async function activate(req,env){
  if(!(await limited(req,env,'activate',25,900))) return noStoreError('too_many_requests',429);
  const data=await readJSON(req);
  const key=normalizedKey(data.key), device=data.device_code;
  if(!validKey(key)||!validDevice(device)) return noStoreError('invalid_key_or_device',400);
  const keyHash=await digest(env.LICENSE_PEPPER,'key:'+key);
  const row=await env.DB.prepare('SELECT * FROM licenses WHERE key_hash=?').bind(keyHash).first();
  if(!row) return noStoreError('invalid_key',401);
  if(statusOf(row)!=='active') return noStoreError(statusOf(row),403);

  // A single atomic INSERT guards against concurrent requests claiming the last slot.
  // Existing devices do not consume another slot; their session is rotated below.
  await env.DB.prepare(`INSERT INTO license_devices (license_id,device_code,activated_at,last_seen_at)
    SELECT l.id,?,?,? FROM licenses l WHERE l.id=? AND l.status='active'
    AND (l.expires_at IS NULL OR l.expires_at>=?)
    AND (l.unlimited_devices=1 OR (SELECT COUNT(*) FROM license_devices WHERE license_id=l.id)<l.max_devices)
    ON CONFLICT(license_id,device_code) DO NOTHING`).bind(device,now(),now(),row.id,now()).run();
  const registered=await env.DB.prepare('SELECT device_code FROM license_devices WHERE license_id=? AND device_code=?').bind(row.id,device).first();
  if(!registered){
    // Preserve old iOS error handling for single-phone licenses.
    return noStoreError(Number(row.max_devices)===1?'device_mismatch':'device_limit_reached',403);
  }
  const token='BS1.'+b64url(randomBytes(32));
  const tokenHash=await digest(env.LICENSE_PEPPER,'session:'+token);
  const issued=now();
  const updated=await env.DB.prepare(`UPDATE license_devices SET session_hash=?,last_seen_at=?
    WHERE license_id=? AND device_code=? AND EXISTS
    (SELECT 1 FROM licenses WHERE id=? AND status='active' AND (expires_at IS NULL OR expires_at>=?))
    RETURNING device_code`).bind(tokenHash,issued,row.id,device,row.id,issued).first();
  if(!updated){
    const latest=await env.DB.prepare('SELECT * FROM licenses WHERE id=?').bind(row.id).first();
    return noStoreError(latest?statusOf(latest):'invalid_key',403);
  }
  // Compatibility fields: preserve first-device behavior for older panel versions.
  await env.DB.prepare(`UPDATE licenses SET device_code=COALESCE(device_code,?),
    activated_at=COALESCE(activated_at,?),last_seen_at=? WHERE id=?`).bind(device,issued,issued,row.id).run();
  await audit(env,row.id,'activate','device:'+device.slice(0,8)+'…');
  return json({...publicState(row),token});
}
async function check(req,env){
  if(!(await limited(req,env,'check',120,900))) return noStoreError('too_many_requests',429);
  const data=await readJSON(req);
  if(!validDevice(data.device_code) || typeof data.token!=='string' || !/^BS1\.[A-Za-z0-9_-]{43}$/.test(data.token)) return noStoreError('invalid_token',401);
  const session=await digest(env.LICENSE_PEPPER,'session:'+data.token);
  const row=await env.DB.prepare(`SELECT l.*,d.device_code AS active_device_code,
    d.last_seen_at AS device_last_seen FROM license_devices d
    JOIN licenses l ON l.id=d.license_id WHERE d.session_hash=?`).bind(session).first();
  if(!row) return noStoreError('invalid_token',401);
  if(row.active_device_code!==data.device_code) return noStoreError('device_mismatch',403);
  if(statusOf(row)!=='active') return noStoreError(statusOf(row),403);
  if(!row.device_last_seen || now()-row.device_last_seen>=3600){
    await env.DB.prepare('UPDATE license_devices SET last_seen_at=? WHERE license_id=? AND device_code=?').bind(now(),row.id,data.device_code).run();
    await env.DB.prepare('UPDATE licenses SET last_seen_at=? WHERE id=?').bind(now(),row.id).run();
  }
  return json(publicState(row));
}
async function signSession(env, payload){
  const body=b64url(enc.encode(JSON.stringify(payload)));
  return body+'.'+await digest(env.SESSION_SECRET,'admin:'+body);
}
async function verifySession(req,env){
  const raw=req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('be_admin='))?.slice(9);
  if(!raw||raw.length>900) return null;
  const parts=raw.split('.'); if(parts.length!==2) return null;
  const expected=await digest(env.SESSION_SECRET,'admin:'+parts[0]);
  if(!equalSafe(expected,parts[1])) return null;
  try {
    const payload=JSON.parse(new TextDecoder().decode(unbase(parts[0])));
    return typeof payload.csrf==='string' && payload.exp>now() && payload.exp<=now()+12*3600 ? payload:null;
  }catch{return null;}
}
function originOK(req){const origin=req.headers.get('origin');return origin === new URL(req.url).origin;}

// Roles aislados: las cuentas colaboradoras solo emiten y consultan sus propias KEYs.
const validUsername = value => typeof value==='string' && /^[a-z0-9_]{3,24}$/.test(value);
// Cloudflare Workers limita PBKDF2 a 100 000 iteraciones por operación.
// IMPORTANTE: mantener la misma cifra en creación, login y reinicio de clave.
const COLLABORATOR_PBKDF2_ITERATIONS = 100000;
const validDelegatePassword = value => typeof value==='string' && value.length>=1 && value.length<=128;
const delegatePlans = { '1D':1, '7D':7, '30D':30, '90D':90 };
const validQuota = value => Number.isInteger(value) && value>=1 && value<=10000;
const validMaxDays = value => [1,7,30,90].includes(value);
const validMaxDevices = value => [1,2,3].includes(value);
async function hashDelegatePassword(password,salt){
  // PBKDF2 + salt exclusivo por usuario; nunca almacenar la contraseña en D1.
  const master=await crypto.subtle.importKey('raw', enc.encode(password), {name:'PBKDF2'},false,['deriveBits']);
  return b64url(new Uint8Array(await crypto.subtle.deriveBits(
    {name:'PBKDF2',hash:'SHA-256',salt:unbase(salt),iterations:COLLABORATOR_PBKDF2_ITERATIONS},master,256)));
}
async function signDelegateSession(env,payload){
  const body=b64url(enc.encode(JSON.stringify(payload)));
  return body+'.'+await digest(env.SESSION_SECRET,'collaborator-session:'+body);
}
async function readDelegateSession(req,env){
  const raw=req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('dr_collab='))?.slice(10);
  if(!raw || raw.length>1000)return null;
  const parts=raw.split('.'); if(parts.length!==2)return null;
  const expected=await digest(env.SESSION_SECRET,'collaborator-session:'+parts[0]);
  if(!equalSafe(expected,parts[1]))return null;
  try{
    const data=JSON.parse(new TextDecoder().decode(unbase(parts[0])));
    if(!validID(data.id) || !Number.isInteger(data.version) || typeof data.csrf!=='string' ||
       data.exp<=now() || data.exp>now()+8*3600)return null;
    const user=await env.DB.prepare('SELECT id,username,active,session_version,quota,max_days,max_devices,allow_lifetime FROM colaboradores WHERE id=?').bind(data.id).first();
    if(!user || user.active!==1 || user.session_version!==data.version)return null;
    return {user,csrf:data.csrf};
  }catch{return null;}
}
// Comprueba la migracion 0008 sin cambiar datos ni revelar el esquema privado.
// La verificacion evita el generico "server_error" si se publica el Worker
// antes de aplicar la migracion de colaboradores en la D1 remota.
async function collaboratorSchema(env){
  const tables=(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('licenses','colaboradores','audit_events')").all()).results || [];
  const names=new Set(tables.map(row=>row.name));
  const missing=[];
  if(!names.has('licenses'))missing.push('licenses');
  if(!names.has('audit_events'))missing.push('audit_events');
  if(!names.has('colaboradores'))missing.push('colaboradores');
  if(names.has('colaboradores')){
    const cols=(await env.DB.prepare('PRAGMA table_info(colaboradores)').all()).results || [];
    const found=new Set(cols.map(row=>row.name));
    for(const name of ['id','username','password_salt','password_hash','active','session_version','quota','max_days','max_devices','allow_lifetime','created_at']){
      if(!found.has(name))missing.push('colaboradores.'+name);
    }
  }
  if(names.has('licenses')){
    const cols=(await env.DB.prepare('PRAGMA table_info(licenses)').all()).results || [];
    if(!cols.some(row=>row.name==='colaborador_id'))missing.push('licenses.colaborador_id');
  }
  return {ready:missing.length===0,missing};
}
function collaboratorMigrationPending(schema){
  return json({ok:false,error:'colaboradores_migracion_pendiente',
    message:'Falta aplicar la migracion 0008_colaboradores.sql en D1 darkrest.',
    missing:schema.missing},503);
}
async function adminColaboradoresAPI(req,env,path){
  const schema=await collaboratorSchema(env);
  if(path==='/admin/api/colaboradores/diagnostico' && req.method==='GET')
    return json({ok:schema.ready,status:schema.ready?'ready':'migrations_pending',missing:schema.missing},
      schema.ready?200:503);
  if(!schema.ready)return collaboratorMigrationPending(schema);

  if(path==='/admin/api/colaboradores' && req.method==='GET'){
    const rows=(await env.DB.prepare(`SELECT c.id,c.username,c.active,c.quota,c.max_days,c.max_devices,c.allow_lifetime,c.created_at,
      (SELECT COUNT(*) FROM licenses l WHERE l.colaborador_id=c.id) AS used FROM colaboradores c ORDER BY c.created_at DESC`).all()).results;
    return json({ok:true,users:rows.map(u=>({...u,active:u.active===1,allow_lifetime:u.allow_lifetime===1,used:Number(u.used)}))});
  }
  if(path==='/admin/api/colaboradores' && req.method==='POST'){
    const data=await readJSON(req);
    const username=String(data.username||'').trim().toLowerCase();
    if(!validUsername(username) || !validDelegatePassword(data.password) || !validQuota(data.quota) ||
       !validMaxDays(data.max_days) || !validMaxDevices(data.max_devices) || typeof data.allow_lifetime!=='boolean')
      return noStoreError('invalid_collaborator_data');
    const exists=await env.DB.prepare('SELECT id FROM colaboradores WHERE username=?').bind(username).first();
    if(exists)return noStoreError('username_in_use',409);
    const id=crypto.randomUUID(),salt=b64url(randomBytes(16)),hash=await hashDelegatePassword(data.password,salt);
    await env.DB.prepare(`INSERT INTO colaboradores
      (id,username,password_salt,password_hash,quota,max_days,max_devices,allow_lifetime,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(id,username,salt,hash,data.quota,data.max_days,data.max_devices,
      data.allow_lifetime?1:0,now()).run();
    await audit(env,null,'collaborator-create','user:'+username);
    return json({ok:true,id,username},201);
  }
  const update=path.match(/^\/admin\/api\/colaboradores\/([0-9a-f-]{36})$/);
  if(update && req.method==='PATCH'){
    const id=update[1],data=await readJSON(req);
    const user=await env.DB.prepare('SELECT id,username FROM colaboradores WHERE id=?').bind(id).first();
    if(!user)return noStoreError('not_found',404);
    if(Object.hasOwn(data,'active')){
      if(typeof data.active!=='boolean' || Object.keys(data).length!==1)return noStoreError('invalid_collaborator_data');
      await env.DB.prepare('UPDATE colaboradores SET active=?,session_version=session_version+1 WHERE id=?').bind(data.active?1:0,id).run();
    }else{
      if(!validQuota(data.quota) || !validMaxDays(data.max_days) || !validMaxDevices(data.max_devices) ||
         typeof data.allow_lifetime!=='boolean' || Object.keys(data).some(k=>!['quota','max_days','max_devices','allow_lifetime'].includes(k)))return noStoreError('invalid_collaborator_data');
      const changed=await env.DB.prepare(`UPDATE colaboradores SET quota=?,max_days=?,max_devices=?,allow_lifetime=?,
        session_version=session_version+1 WHERE id=? AND ?>=(SELECT COUNT(*) FROM licenses WHERE colaborador_id=?) RETURNING id`)
        .bind(data.quota,data.max_days,data.max_devices,data.allow_lifetime?1:0,id,data.quota,id).first();
      if(!changed)return noStoreError('quota_below_used',409);
    }
    await audit(env,null,'collaborator-update','user:'+user.username);
    return json({ok:true});
  }
  // El propietario puede eliminar un acceso sin destruir las KEYs ya entregadas.
  // La FK de migracion 0008 es ON DELETE SET NULL: las KEYs quedan en el
  // dashboard del administrador, sin propietario delegado.
  if(update && req.method==='DELETE'){
    const removed=await env.DB.prepare('DELETE FROM colaboradores WHERE id=? RETURNING username')
      .bind(update[1]).first();
    if(!removed)return noStoreError('not_found',404);
    await audit(env,null,'collaborator-delete','user:'+removed.username);
    return json({ok:true,deleted:true,licenses_preserved:true});
  }
  const reset=path.match(/^\/admin\/api\/colaboradores\/([0-9a-f-]{36})\/password$/);
  if(reset && req.method==='POST'){
    const data=await readJSON(req);
    if(!validDelegatePassword(data.password))return noStoreError('invalid_password');
    const salt=b64url(randomBytes(16)),hash=await hashDelegatePassword(data.password,salt);
    const changed=await env.DB.prepare(`UPDATE colaboradores SET password_salt=?,password_hash=?,session_version=session_version+1
      WHERE id=? RETURNING username`).bind(salt,hash,reset[1]).first();
    if(!changed)return noStoreError('not_found',404);
    await audit(env,null,'collaborator-password-reset','user:'+changed.username);
    return json({ok:true});
  }
  return noStoreError('not_found',404);
}
async function collaboratorAPI(req,env,path,session){
  if(!session)return noStoreError('not_authenticated',401);
  if(req.method!=='GET' && (!originOK(req)||req.headers.get('x-csrf-token')!==session.csrf))return noStoreError('csrf',403);
  const u=session.user;
  if(path==='/colaboradores/api/me' && req.method==='GET'){
    const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM licenses WHERE colaborador_id=?').bind(u.id).first();
    return json({ok:true,user:{username:u.username,quota:u.quota,used:Number(count.n),max_days:u.max_days,
      max_devices:u.max_devices,allow_lifetime:u.allow_lifetime===1}});
  }
  if(path==='/colaboradores/api/licenses' && req.method==='GET'){
    const rows=(await env.DB.prepare(`SELECT id,plan,status,expires_at,note FROM licenses WHERE colaborador_id=?
      ORDER BY created_at DESC LIMIT 100`).bind(u.id).all()).results;
    return json({ok:true,licenses:rows.map(row=>({...row,status:statusOf(row)}))});
  }
  if(path==='/colaboradores/api/licenses' && req.method==='POST'){
    const data=await readJSON(req);
    const plan=data.plan;
    if(!Object.hasOwn(delegatePlans,plan) && plan!=='LIFETIME')return noStoreError('plan_not_allowed',403);
    if(plan==='LIFETIME' && u.allow_lifetime!==1)return noStoreError('plan_not_allowed',403);
    if(plan!=='LIFETIME' && delegatePlans[plan]>u.max_days)return noStoreError('plan_not_allowed',403);
    const maxDevices=data.max_devices;
    if(!Number.isInteger(maxDevices) || maxDevices<1 || maxDevices>u.max_devices)return noStoreError('device_limit_not_allowed',403);
    const note=bounded(data.note,180);
    const id=crypto.randomUUID(),key=newKey(),created=now();
    const keyHash=await digest(env.LICENSE_PEPPER,'key:'+normalizedKey(key));
    const encrypted=await encryptLicenseKey(env,id,key);
    const expiry=plan==='LIFETIME'?null:created+delegatePlans[plan]*86400;
    // IMPORTANTE: el control del cupo y la inserción se realizan en UNA sentencia
    // de escritura SQLite. D1 serializa las escrituras concurrentes.
    const inserted=await env.DB.prepare(`INSERT INTO licenses
      (id,key_hash,key_encrypted,plan,created_at,expires_at,note,max_devices,colaborador_id)
      SELECT ?,?,?,?,?,?,?,?,c.id FROM colaboradores c
      WHERE c.id=? AND c.active=1 AND c.max_devices>=? AND
        ((?='LIFETIME' AND c.allow_lifetime=1) OR (?!='LIFETIME' AND c.max_days>=?)) AND
        (SELECT COUNT(*) FROM licenses WHERE colaborador_id=c.id)<c.quota RETURNING id`)
      .bind(id,keyHash,encrypted,plan,created,expiry,note,maxDevices,u.id,maxDevices,
        plan,plan,plan==='LIFETIME'?0:delegatePlans[plan]).first();
    if(!inserted)return noStoreError('quota_or_permission_denied',403);
    await audit(env,id,'collaborator-create','user:'+u.username+';plan:'+plan+';devices:'+maxDevices);
    return json({ok:true,id,key,plan,max_devices:maxDevices,expires_at:expiry},201);
  }
  const retrieve=path.match(/^\/colaboradores\/api\/licenses\/([0-9a-f-]{36})\/key$/);
  if(retrieve && req.method==='GET'){
    if(req.headers.get('x-csrf-token')!==session.csrf)return noStoreError('csrf',403);
    const row=await env.DB.prepare('SELECT id,key_encrypted FROM licenses WHERE id=? AND colaborador_id=?').bind(retrieve[1],u.id).first();
    if(!row)return noStoreError('not_found',404);
    if(!row.key_encrypted)return noStoreError('key_not_recoverable',409);
    const key=await decryptLicenseKey(env,row.id,row.key_encrypted);
    await audit(env,row.id,'collaborator-copy-key','user:'+u.username);
    return json({ok:true,key});
  }
  // Acciones sobre KEYs: cada SQL exige colaborador_id del usuario autenticado.
  // No confiar en el ID enviado por el navegador ni permitir rutas de /admin.
  const licenseMatch=path.match(/^\/colaboradores\/api\/licenses\/([0-9a-f-]{36})$/);
  if(licenseMatch && req.method==='DELETE'){
    const id=licenseMatch[1];
    const deleted=await env.DB.prepare(`DELETE FROM licenses WHERE id=? AND colaborador_id=?
      AND EXISTS (SELECT 1 FROM colaboradores c WHERE c.id=? AND c.active=1)
      RETURNING id`).bind(id,u.id,u.id).first();
    if(!deleted)return noStoreError('not_found',404);
    // D1 / SQLite elimina las asociaciones de telefonos con ON DELETE CASCADE.
    await audit(env,id,'collaborator-delete-key','user:'+u.username+';permanent');
    return json({ok:true,deleted:true});
  }
  const actionMatch=path.match(/^\/colaboradores\/api\/licenses\/([0-9a-f-]{36})\/(renew|revoke|reset-device)$/);
  if(actionMatch && req.method==='POST'){
    const [,id,action]=actionMatch;
    const row=await env.DB.prepare('SELECT id,status,expires_at FROM licenses WHERE id=? AND colaborador_id=?')
      .bind(id,u.id).first();
    if(!row)return noStoreError('not_found',404);
    if(action==='renew'){
      const data=await readJSON(req);
      const days=data.days;
      if(!Object.values(delegatePlans).includes(days) || days>u.max_days || Object.keys(data).some(k=>k!=='days'))
        return noStoreError('plan_not_allowed',403);
      if(row.expires_at===null)return noStoreError('lifetime_has_no_expiry',409);
      if(row.status==='revoked')return noStoreError('revoked',409);
      // Un solo UPDATE evita perder dias por renovaciones concurrentes.
      // El maximo permitido se comprueba de nuevo en D1 al escribir.
      const changed=await env.DB.prepare(`UPDATE licenses SET expires_at=MAX(expires_at,?)+?
        WHERE id=? AND colaborador_id=? AND status='active' AND expires_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM colaboradores c WHERE c.id=? AND c.active=1 AND c.max_days>=?)
        RETURNING expires_at`).bind(now(),days*86400,id,u.id,u.id,days).first();
      if(!changed)return noStoreError('permission_or_status_changed',409);
      await audit(env,id,'collaborator-renew','user:'+u.username+';days:'+days);
      return json({ok:true,expires_at:changed.expires_at});
    }
    if(action==='revoke'){
      const changed=await env.DB.prepare(`UPDATE licenses SET status='revoked' WHERE id=? AND colaborador_id=?
        AND EXISTS (SELECT 1 FROM colaboradores c WHERE c.id=? AND c.active=1)
        RETURNING id`).bind(id,u.id,u.id).first();
      if(!changed)return noStoreError('not_found',404);
      await audit(env,id,'collaborator-revoke','user:'+u.username);
      return json({ok:true});
    }
    if(action==='reset-device'){
      // Comprobar autorizacion antes de borrar vinculaciones; ambas consultas
      // siguen ligadas al ID del colaborador, incluso si cambia el propietario.
      const ownership=await env.DB.prepare(`SELECT l.id FROM licenses l JOIN colaboradores c ON c.id=l.colaborador_id
        WHERE l.id=? AND l.colaborador_id=? AND c.active=1`).bind(id,u.id).first();
      if(!ownership)return noStoreError('not_found',404);
      await env.DB.prepare(`DELETE FROM license_devices WHERE license_id=? AND EXISTS
        (SELECT 1 FROM licenses l JOIN colaboradores c ON c.id=l.colaborador_id
        WHERE l.id=? AND l.colaborador_id=? AND c.active=1)`).bind(id,id,u.id).run();
      const changed=await env.DB.prepare(`UPDATE licenses SET device_code=NULL,activated_at=NULL,
        session_hash=NULL,last_seen_at=NULL WHERE id=? AND colaborador_id=?
        AND EXISTS (SELECT 1 FROM colaboradores c WHERE c.id=? AND c.active=1) RETURNING id`)
        .bind(id,u.id,u.id).first();
      if(!changed)return noStoreError('not_found',404);
      await audit(env,id,'collaborator-reset-device','user:'+u.username+';all-devices');
      return json({ok:true});
    }
  }
  return noStoreError('not_found',404);
}
async function adminAPI(req,env,path,session){
  if(!session)return noStoreError('not_authenticated',401);
  if(req.method!=='GET' && (!originOK(req)||req.headers.get('x-csrf-token')!==session.csrf))return noStoreError('csrf',403);
  if(path.startsWith('/admin/api/colaboradores'))return await adminColaboradoresAPI(req,env,path);
  if(path.startsWith('/admin/api/patches'))return await adminPatches(req,env,path);
  if(path==='/admin/api/licenses' && req.method==='GET'){
    // Paginación y filtros se aplican en D1 antes del LIMIT. API de clientes intacta.
    const u = new URL(req.url);
    const search = bounded(u.searchParams.get('q') || '', 80).trim();
    const filterStatus = u.searchParams.get('status') || 'all';
    const filterPlan = u.searchParams.get('plan') || 'all';
    const pageRaw = Number(u.searchParams.get('page') || 1);
    const listPage = Number.isInteger(pageRaw) && pageRaw>=1 && pageRaw<=100000 ? pageRaw : 1;
    if(!['all','active','expired','revoked','unbound','expiring'].includes(filterStatus)) return noStoreError('invalid_status');
    if(filterPlan!=='all' && filterPlan!=='CUSTOM' && !Object.hasOwn(PLAN_DAYS, filterPlan)) return noStoreError('invalid_plan');
    const conditions = [], bindings = [], current = now();
    if(search){
      conditions.push('(id LIKE ? OR device_code LIKE ? OR note LIKE ?)');
      bindings.push('%'+search+'%', '%'+search+'%', '%'+search+'%');
    }
    if(filterPlan==='CUSTOM') conditions.push('custom_duration_hours IS NOT NULL');
    else if(filterPlan!=='all') {conditions.push('custom_duration_hours IS NULL AND plan=?'); bindings.push(filterPlan);}
    if(filterStatus==='revoked') conditions.push("status='revoked'");
    if(filterStatus==='active') {conditions.push("status='active' AND (expires_at IS NULL OR expires_at>=?)");bindings.push(current);}
    if(filterStatus==='expired') {conditions.push("status='active' AND expires_at<?");bindings.push(current);}
    if(filterStatus==='unbound') conditions.push('NOT EXISTS (SELECT 1 FROM license_devices d WHERE d.license_id=licenses.id)');
    if(filterStatus==='expiring') {conditions.push("status='active' AND expires_at>=? AND expires_at<=?");bindings.push(current,current+7*86400);}
    const where = conditions.length ? ' WHERE '+conditions.join(' AND ') : '';
    const select = `SELECT id,CASE WHEN custom_duration_hours IS NOT NULL THEN 'CUSTOM' ELSE plan END AS plan,
      custom_duration_hours,status,created_at,expires_at,device_code,activated_at,last_seen_at,note,
      CASE WHEN unlimited_devices=1 THEN 0 ELSE max_devices END AS max_devices,
      (SELECT COUNT(*) FROM license_devices d WHERE d.license_id=licenses.id) AS device_count,
      (SELECT MAX(last_seen_at) FROM license_devices d WHERE d.license_id=licenses.id) AS latest_seen_at,
      (key_encrypted IS NOT NULL) AS key_available FROM licenses`;
    let countQuery = env.DB.prepare('SELECT COUNT(*) AS matched FROM licenses'+where);
    if(bindings.length) countQuery = countQuery.bind(...bindings);
    const countMatch = await countQuery.first();
    const rows = (await env.DB.prepare(select+where+' ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET ?').bind(...bindings,(listPage-1)*50).all()).results;
    const summary = await env.DB.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='revoked' THEN 1 ELSE 0 END) AS revoked,
      SUM(CASE WHEN status='active' AND (expires_at IS NULL OR expires_at>=?) THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN status='active' AND expires_at<? THEN 1 ELSE 0 END) AS expired,
      SUM(CASE WHEN status='active' AND expires_at>=? AND expires_at<=? THEN 1 ELSE 0 END) AS expiring,
      SUM(CASE WHEN EXISTS(SELECT 1 FROM license_devices d WHERE d.license_id=licenses.id) THEN 1 ELSE 0 END) AS linked,
      SUM(CASE WHEN NOT EXISTS(SELECT 1 FROM license_devices d WHERE d.license_id=licenses.id) THEN 1 ELSE 0 END) AS unbound,
      SUM(CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END) AS lifetime
      FROM licenses`).bind(current,current,current,current+7*86400).first();
    const matched=Number(countMatch?.matched||0);
    return json({ok:true,licenses:rows.map(row=>({...row,key_available:Boolean(row.key_available),computed_status:statusOf(row,current)})),
      total:Number(summary?.total||0),active:Number(summary?.active||0),revoked:Number(summary?.revoked||0),
      expired:Number(summary?.expired||0),expiring:Number(summary?.expiring||0),
      linked:Number(summary?.linked||0),unbound:Number(summary?.unbound||0),lifetime:Number(summary?.lifetime||0),
      pagination:{page:listPage,page_size:50,matched,pages:Math.max(1,Math.ceil(matched/50))}});
  }
  if(path==='/admin/api/audit' && req.method==='GET'){
    const data=await env.DB.prepare('SELECT action,license_id,detail,created_at FROM audit_events ORDER BY created_at DESC LIMIT 80').all();
    return json({ok:true,events:data.results});
  }
  if(path==='/admin/api/licenses' && req.method==='POST'){
    const data=await readJSON(req), plan=data.plan;
    if(plan!=='CUSTOM' && !Object.hasOwn(PLAN_DAYS,plan))return noStoreError('invalid_plan');
    const totalCustomHours=plan==='CUSTOM'?customHours(data.days,data.hours):null;
    if(plan==='CUSTOM' && totalCustomHours===null)return noStoreError('invalid_custom_duration');
    const maxDevices=Number(data.max_devices ?? 1);
    if(!validDeviceChoice(maxDevices))return noStoreError('invalid_device_limit');
    const device=bounded(data.device_code,64).trim().toUpperCase();
    if(device && !validDevice(device))return noStoreError('invalid_device');
    const note=bounded(data.note,180);
    const id=crypto.randomUUID(), key=newKey(), issued=now();
    const keyHash=await digest(env.LICENSE_PEPPER,'key:'+normalizedKey(key));
    const exp=plan==='CUSTOM'?issued+totalCustomHours*3600:
      PLAN_DAYS[plan]===null ? null : issued+PLAN_DAYS[plan]*86400;
    // The original D1 schema has a CHECK limited to the 5 legacy plan labels.
    // For custom licenses the legacy plan slot is '1D', but the new duration
    // column records the real value. All public/admin APIs expose 'CUSTOM'.
    const storedPlan=plan==='CUSTOM'?'1D':plan;
    const keyEncrypted=await encryptLicenseKey(env,id,key);
    const insert=env.DB.prepare(`INSERT INTO licenses
      (id,key_hash,key_encrypted,plan,created_at,expires_at,device_code,note,max_devices,unlimited_devices,custom_duration_hours)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(id,keyHash,keyEncrypted,storedPlan,issued,exp,device||null,note,
      maxDevices===0?STORED_UNLIMITED_CAP:maxDevices,maxDevices===0?1:0,totalCustomHours);
    if(device){
      // D1 batches are transactional: never create a half-bound license.
      const bindDevice=env.DB.prepare(`INSERT INTO license_devices
        (license_id,device_code,activated_at,last_seen_at) VALUES (?,?,?,?)`).bind(id,device,issued,null);
      await env.DB.batch([insert,bindDevice]);
    }else await insert.run();
    await audit(env,id,'create','plan:'+plan+';hours:'+(totalCustomHours??'preset')+';devices:'+maxDevices);
    return json({ok:true,id,key,plan,expires_at:exp,max_devices:maxDevices,custom_duration_hours:totalCustomHours},201);
  }
  const listDevicesMatch=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})\/devices$/);
  if(listDevicesMatch && req.method==='GET'){
    const row=await env.DB.prepare('SELECT CASE WHEN unlimited_devices=1 THEN 0 ELSE max_devices END AS max_devices FROM licenses WHERE id=?').bind(listDevicesMatch[1]).first();
    if(!row)return noStoreError('not_found',404);
    const records=await env.DB.prepare(`SELECT device_code,activated_at,last_seen_at FROM license_devices
      WHERE license_id=? ORDER BY activated_at,device_code`).bind(listDevicesMatch[1]).all();
    return json({ok:true,max_devices:row.max_devices,devices:records.results});
  }
  const removeDeviceMatch=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})\/devices\/([A-F0-9]{32})$/);
  if(removeDeviceMatch && req.method==='DELETE'){
    const [,id,device]=removeDeviceMatch;
    const removed=await env.DB.prepare('DELETE FROM license_devices WHERE license_id=? AND device_code=? RETURNING device_code').bind(id,device).first();
    if(!removed)return noStoreError('not_found',404);
    // Old single-device columns are used only for compatibility.
    await env.DB.prepare(`UPDATE licenses SET device_code=NULL,session_hash=NULL,activated_at=NULL
      WHERE id=? AND device_code=?`).bind(id,device).run();
    await audit(env,id,'remove-device','device:'+device.slice(0,8)+'…');
    return json({ok:true});
  }
  // The old version stored only hashes. Its keys cannot be reconstructed; do not
  // generate a replacement silently, since that would invalidate a customer KEY.
  const copyMatch=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})\/key$/);
  if(copyMatch && req.method==='GET'){
    // Require a session-specific CSRF token even for this sensitive read.
    if(req.headers.get('x-csrf-token')!==session.csrf)return noStoreError('csrf',403);
    const row=await env.DB.prepare('SELECT id,key_encrypted FROM licenses WHERE id=?').bind(copyMatch[1]).first();
    if(!row)return noStoreError('not_found',404);
    if(!row.key_encrypted)return noStoreError('key_not_recoverable',409);
    const key=await decryptLicenseKey(env,row.id,row.key_encrypted);
    return json({ok:true,key});
  }
  // Optional recovery for an older KEY only when the administrator already knows
  // its exact text. Verify that it matches the saved hash before encrypting it.
  const importMatch=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})\/store-key$/);
  if(importMatch && req.method==='POST'){
    const data=await readJSON(req);
    const key=normalizedKey(data.key);
    if(!validKey(key))return noStoreError('invalid_key',400);
    const row=await env.DB.prepare('SELECT id,key_hash,key_encrypted FROM licenses WHERE id=?').bind(importMatch[1]).first();
    if(!row)return noStoreError('not_found',404);
    if(row.key_encrypted)return noStoreError('key_already_stored',409);
    const expected=await digest(env.LICENSE_PEPPER,'key:'+key);
    if(!equalSafe(row.key_hash,expected))return noStoreError('key_does_not_match_license',403);
    // Preserve the original layout when storing it for future copy operations.
    const formatted='BX-'+key.slice(2).match(/.{1,4}/g).join('-');
    const encrypted=await encryptLicenseKey(env,row.id,formatted);
    await env.DB.prepare('UPDATE licenses SET key_encrypted=? WHERE id=? AND key_encrypted IS NULL').bind(encrypted,row.id).run();
    await audit(env,row.id,'backup-key','Original existing key registered');
    return json({ok:true});
  }
  const deleteMatch=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})$/);
  if(deleteMatch && req.method==='DELETE'){
    const deleted=await env.DB.prepare('DELETE FROM licenses WHERE id=? RETURNING id').bind(deleteMatch[1]).first();
    if(!deleted)return noStoreError('not_found',404);
    await audit(env,deleteMatch[1],'delete','Permanently deleted by administrator');
    return json({ok:true,deleted:true});
  }
  const match=path.match(/^\/admin\/api\/licenses\/([0-9a-f-]{36})\/(revoke|restore|renew|reset-device|note|device-limit)$/);
  if(match && req.method==='POST'){
    const [,id,action]=match;
    const row=await env.DB.prepare('SELECT * FROM licenses WHERE id=?').bind(id).first();
    if(!row)return noStoreError('not_found',404);
    if(action==='revoke'){
      await env.DB.prepare("UPDATE licenses SET status='revoked' WHERE id=?").bind(id).run();
    }else if(action==='restore'){
      await env.DB.prepare("UPDATE licenses SET status='active' WHERE id=?").bind(id).run();
    }else if(action==='reset-device'){
      await env.DB.prepare('DELETE FROM license_devices WHERE license_id=?').bind(id).run();
      await env.DB.prepare('UPDATE licenses SET device_code=NULL,activated_at=NULL,session_hash=NULL,last_seen_at=NULL WHERE id=?').bind(id).run();
    }else if(action==='renew'){
      const data=await readJSON(req);
      // Legacy API: {days:1|7|30|90}. New API: {days:<any>,hours:0..23}.
      const totalHours=data.hours===undefined ?
        ([1,7,30,90].includes(data.days)?data.days*24:null):
        customHours(data.days,data.hours);
      if(totalHours===null)return noStoreError('invalid_duration');
      if(row.expires_at===null)return noStoreError('lifetime_has_no_expiry');
      const newExpiry=Math.max(now(),row.expires_at)+totalHours*3600;
      await env.DB.prepare('UPDATE licenses SET expires_at=? WHERE id=?').bind(newExpiry,id).run();
    }else if(action==='device-limit'){
      const data=await readJSON(req);
      const maxDevices=Number(data.max_devices);
      if(!validDeviceChoice(maxDevices))return noStoreError('invalid_device_limit');
      // Guarded UPDATE prevents lowering below occupied slots even with parallel requests.
      const changed=await env.DB.prepare(`UPDATE licenses SET max_devices=?,unlimited_devices=? WHERE id=? AND
        (?=1 OR (SELECT COUNT(*) FROM license_devices WHERE license_id=?)<=?) RETURNING id`)
        .bind(maxDevices===0?STORED_UNLIMITED_CAP:maxDevices,maxDevices===0?1:0,id,
          maxDevices===0?1:0,id,maxDevices).first();
      if(!changed)return noStoreError('limit_below_used',409);
    }else if(action==='note'){
      const data=await readJSON(req);
      await env.DB.prepare('UPDATE licenses SET note=? WHERE id=?').bind(bounded(data.note,180),id).run();
    }
    await audit(env,id,action,action==='renew'? 'duration-extended':action==='device-limit'?'device slots updated':'' );
    return json({ok:true});
  }
  return noStoreError('not_found',404);
}
export default {
  async scheduled(event,env){
    // Prevent indefinite growth of the per-IP rate-limit counters.
    await env.DB.prepare('DELETE FROM rate_limits WHERE period<? AND endpoint=?').bind(Math.floor(now()/900)-96,'activate').run();
    await env.DB.prepare('DELETE FROM rate_limits WHERE period<? AND endpoint=?').bind(Math.floor(now()/900)-96,'check').run();
    await env.DB.prepare('DELETE FROM rate_limits WHERE period<? AND endpoint=?').bind(Math.floor(now()/900)-96,'admin-login').run();
    await env.DB.prepare('DELETE FROM rate_limits WHERE period<? AND endpoint=?').bind(Math.floor(now()/900)-96,'collaborator-login').run();
  },
  async fetch(req,env){
    try{
      const u=new URL(req.url), path=u.pathname;
      // /health diagnostica el Worker ANTES del bloqueo por secretos.
      // Nunca revela contrasenas, tokens ni el UUID de la cuenta.
      if(path==='/health' && req.method==='GET'){
        const missing = [];
        if(!env.DB) missing.push('DB');
        if(!env.ADMIN_PASSWORD) missing.push('ADMIN_PASSWORD');
        if(!env.SESSION_SECRET) missing.push('SESSION_SECRET');
        if(!env.LICENSE_PEPPER) missing.push('LICENSE_PEPPER');
        if(missing.length) return json({ok:false,service:'DARK RESET LICENSE PRO',
          status:'configuration_incomplete',missing},503);
        try {
          const migrated=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='licenses'").first();
          if(!migrated) return json({ok:false,service:'DARK RESET LICENSE PRO',status:'migrations_pending'},503);
        } catch(e) {
          console.error('DARK RESET health D1:',e?.message || 'D1 check failed');
          return json({ok:false,service:'DARK RESET LICENSE PRO',status:'d1_unavailable'},503);
        }
        const schema=await collaboratorSchema(env);
        if(!schema.ready) return json({ok:false,service:'DARK RESET LICENSE PRO',
          status:'migrations_pending',feature:'colaboradores',missing:schema.missing},503);
        return json({ok:true,service:'DARK RESET LICENSE PRO',status:'ready'});
      }
      if(!env.DB||!env.ADMIN_PASSWORD||!env.SESSION_SECRET||!env.LICENSE_PEPPER){
        if(req.method==='GET' && (path==='/' || path==='/admin')){
          const nonce=b64url(randomBytes(16));
          return page('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DARK RESET - Configuración pendiente</title><body style="background:#090e1c;color:#ecfaff;font:16px system-ui;max-width:640px;margin:15vh auto;padding:24px"><h1>DARK RESET</h1><h2>Servidor pendiente de configurar</h2><p>El Worker existe, pero faltan recursos o secretos de administración. Comprueba <code>/health</code> y configura ADMIN_PASSWORD, SESSION_SECRET y LICENSE_PEPPER desde Wrangler.</p><p>La app no podrá validar keys hasta finalizar la configuración de D1 y las migraciones.</p></body></html>',nonce);
        }
        return noStoreError('server_secrets_not_configured',503);
      }
      if(path==='/api/v1/activate' && req.method==='POST')return await activate(req,env);
      if(path==='/api/v1/check' && req.method==='POST')return await check(req,env);
      if(path==='/api/v1/patches' || path.startsWith('/api/v1/patches/'))return await customerPatches(req,env,path);
      if(path==='/colaboradores/login' && req.method==='POST'){
        if(!originOK(req))return noStoreError('origin',403);
        if(!(await limited(req,env,'collaborator-login',8,900)))return noStoreError('too_many_attempts',429);
        const data=await readJSON(req);
        const username=typeof data.username==='string'?data.username.trim().toLowerCase():'';
        if(!validUsername(username)||typeof data.password!=='string'||data.password.length>128)return noStoreError('login_failed',401);
        const account=await env.DB.prepare('SELECT * FROM colaboradores WHERE username=?').bind(username).first();
        // Calcular siempre PBKDF2 para no facilitar enumeración de usuarios.
        const candidate=await hashDelegatePassword(data.password,account?.password_salt || b64url(new Uint8Array(16)));
        if(!account||account.active!==1||!equalSafe(candidate,account.password_hash))return noStoreError('login_failed',401);
        const token=await signDelegateSession(env,{id:account.id,version:account.session_version,
          csrf:b64url(randomBytes(24)),exp:now()+8*3600});
        return json({ok:true},200,{'set-cookie':'dr_collab='+token+'; Path=/colaboradores; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});
      }
      if(path==='/colaboradores' && req.method==='GET'){
        const session=await readDelegateSession(req,env);
        const nonce=b64url(randomBytes(16));
        return page(session?colaboradoresDashboardHTML(nonce,session.csrf):colaboradoresLoginHTML(nonce),nonce);
      }
      if(path==='/colaboradores/logout' && req.method==='POST'){
        const session=await readDelegateSession(req,env);
        if(!session||!originOK(req)||req.headers.get('x-csrf-token')!==session.csrf)return noStoreError('csrf',403);
        return json({ok:true},200,{'set-cookie':'dr_collab=; Path=/colaboradores; HttpOnly; Secure; SameSite=Strict; Max-Age=0'});
      }
      if(path.startsWith('/colaboradores/api/'))return await collaboratorAPI(req,env,path,await readDelegateSession(req,env));
      if(path==='/admin/login' && req.method==='POST'){
        if(!originOK(req))return noStoreError('origin',403);
        if(!(await limited(req,env,'admin-login',8,900)))return noStoreError('too_many_attempts',429);
        const data=await readJSON(req);
        if(typeof data.password!=='string'||data.password.length<1||data.password.length>512)return noStoreError('login_failed',401);
        if(!equalSafe(await digest(env.SESSION_SECRET,'password:'+data.password), await digest(env.SESSION_SECRET,'password:'+env.ADMIN_PASSWORD)))
          return noStoreError('login_failed',401);
        const payload={exp:now()+8*3600,csrf:b64url(randomBytes(24))};
        const cookie=await signSession(env,payload);
        return json({ok:true},200,{'set-cookie':'be_admin='+cookie+'; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});
      }
      const session=await verifySession(req,env);
      if(path==='/admin/logout' && req.method==='POST'){
        if(!session||!originOK(req)||req.headers.get('x-csrf-token')!==session.csrf)return noStoreError('unauthorized',403);
        return json({ok:true},200,{'set-cookie':'be_admin=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0'});
      }
      if(path==='/admin/colaboradores' && req.method==='GET'){
        if(!session)return Response.redirect(u.origin+'/admin',302);
        const nonce=b64url(randomBytes(16));
        return page(adminColaboradoresHTML(nonce,session.csrf),nonce);
      }
      if(path==='/admin' && req.method==='GET'){
        const nonce=b64url(randomBytes(16));
        return page(session?dashboardHTML(nonce,session.csrf):loginHTML(nonce),nonce);
      }
      if(path.startsWith('/admin/api/'))return await adminAPI(req,env,path,session);
      if(path==='/' && req.method==='GET')return Response.redirect(u.origin+'/admin',302);
      return noStoreError('not_found',404);
    } catch(e){
      // Never expose SQL errors or secret data to clients.
      const id=crypto.randomUUID().slice(0,8);
      console.error('DARK RESET error reference',id,'path',new URL(req.url).pathname,'details',e?.message || String(e));
      return json({ok:false,error:'server_error',reference:id},500);
    }
  }
};
