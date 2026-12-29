// DARK RESET CLOUD PATCH PRO — private Workers KV store.
// Native presets accept raw binary payloads. Custom projects still use .ekpatch.
// Keys never leave the Worker.
const enc = new TextEncoder();
const MAX_PACKAGE_BYTES = 25 * 1024 * 1024; // Workers KV hard limit: 25 MiB per value
const NATIVE_IDS = new Set(['aim-drag','aim-neck','antenna','aim-body','aim-chest','magic']);
const HEADERS = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const respond = (payload,status=200) => new Response(JSON.stringify(payload),{status,headers:HEADERS});
const bad = (error,status=400) => respond({ok:false,error},status);
const isID = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,47}$/.test(id);
const isVersion = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,23}$/.test(v);
const cleanName = x => typeof x === 'string' ? x.trim() : '';
const validToken = x => typeof x === 'string' && /^BS1\.[A-Za-z0-9_-]{43}$/.test(x);
const validDevice = x => typeof x === 'string' && /^[A-F0-9]{32}$/.test(x);
const now = () => Math.floor(Date.now()/1000);
const safeStatus = row => row.status==='active' && (row.expires_at===null || row.expires_at>=now());
const b64url = data => btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function digest(secret,prefix,content){
  const key = await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(prefix+content))));
}
const hex = bytes => [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const patchMeta = row => ({id:row.id,name:row.name,version:row.version,sha256:row.sha256,byte_size:row.byte_size,updated_at:row.updated_at,enabled:!!row.enabled,payload_format:row.payload_format||'ekpatch'});

// Never use a license key, device code or cookie as an object identifier. A valid
// activation SESSION is mandatory on EACH listing and EACH download.
async function sessionLicense(req,env){
  const raw=req.headers.get('authorization')||'';
  const token=raw.startsWith('Bearer ')?raw.slice(7):'';
  const device=req.headers.get('x-device-code');
  if(!validToken(token)||!validDevice(device))return {error:'invalid_token',status:401};
  const sessionHash=await digest(env.LICENSE_PEPPER,'session:',token);
  const row=await env.DB.prepare(`SELECT l.status,l.expires_at,d.device_code
    FROM license_devices d JOIN licenses l ON l.id=d.license_id WHERE d.session_hash=?`)
    .bind(sessionHash).first();
  if(!row)return {error:'invalid_token',status:401};
  if(row.device_code!==device)return {error:'device_mismatch',status:403};
  if(!safeStatus(row))return {error:row.status==='revoked'?'revoked':'expired',status:403};
  return {ok:true};
}

export async function customerPatches(req,env,path){
  if(!env.PATCH_KV)return bad('kv_not_configured',503);
  if(req.method!=='GET')return bad('method_not_allowed',405);
  const active=await sessionLicense(req,env);
  if(!active.ok)return bad(active.error,active.status);
  if(path==='/api/v1/patches'){
    const rows=await env.DB.prepare(`SELECT id,name,version,sha256,byte_size,updated_at,enabled,payload_format
      FROM cloud_patches WHERE enabled=1 ORDER BY updated_at DESC LIMIT 200`).all();
    return respond({ok:true,patches:rows.results.map(patchMeta),server_time:now()});
  }
  const match=path.match(/^\/api\/v1\/patches\/([a-z0-9-]{2,48})\/download$/);
  if(!match||!isID(match[1]))return bad('not_found',404);
  const row=await env.DB.prepare('SELECT * FROM cloud_patches WHERE id=? AND enabled=1').bind(match[1]).first();
  if(!row)return bad('not_found',404);
  // Immutable object keys avoid stale values when updates propagate between KV edges.
  // Newly published values may still need time to become visible globally.
  const bytes=await env.PATCH_KV.get(row.object_key, 'arrayBuffer');
  if(!bytes)return bad('storage_not_propagated_retry',503);
  if(bytes.byteLength!==Number(row.byte_size))return bad('storage_integrity_error',503);
  const checksum=hex(await crypto.subtle.digest('SHA-256',bytes));
  if(checksum!==row.sha256)return bad('storage_integrity_error',503);
  return new Response(bytes,{
    status:200,
    headers:{'content-type':'application/octet-stream','cache-control':'private, no-store',
      'x-content-type-options':'nosniff','x-patch-sha256':row.sha256,
      'x-patch-version':row.version,'content-length':String(row.byte_size),
      'x-patch-format':row.payload_format||'ekpatch',
      'content-disposition':(row.payload_format==='raw' ? 'attachment; filename="patch.bin"' : 'attachment; filename="patch.ekpatch"')}
  });
}

export async function adminPatches(req,env,path){
  if(!env.PATCH_KV)return bad('kv_not_configured',503);
  if(path==='/admin/api/patches'&&req.method==='GET'){
    const rows=await env.DB.prepare(`SELECT id,name,version,sha256,byte_size,updated_at,enabled,payload_format FROM cloud_patches
      ORDER BY updated_at DESC LIMIT 200`).all();
    return respond({ok:true,patches:rows.results.map(patchMeta),limit_bytes:MAX_PACKAGE_BYTES});
  }
  const match=path.match(/^\/admin\/api\/patches\/([a-z0-9-]{2,48})$/);
  if(!match||!isID(match[1]))return bad('not_found',404);
  const id=match[1];
  if(req.method==='PUT'){
    const url=new URL(req.url);
    const name=cleanName(url.searchParams.get('name'));
    const requestedVersion=cleanName(url.searchParams.get('version'));
    const payloadFormat=url.searchParams.get('format')==='raw'?'raw':'ekpatch';
    if(url.searchParams.has('format')&&!['raw','ekpatch'].includes(url.searchParams.get('format')))return bad('invalid_format');
    if(payloadFormat==='raw'&&!NATIVE_IDS.has(id))return bad('raw_only_for_native_patch',400);
    if(!name||enc.encode(name).length>80||(!isVersion(requestedVersion)&&requestedVersion!=='auto'))
      return bad('invalid_patch_metadata');
    // El formulario rápido no obliga a escribir versiones o IDs manualmente.
    // Compatibilidad: la API antigua sigue aceptando versiones explícitas.
    const prior=await env.DB.prepare('SELECT object_key,version FROM cloud_patches WHERE id=?').bind(id).first();
    const oldNumber=prior && /^(?:v)?([0-9]+)(?:\.0)?$/.exec(prior.version);
    const version=requestedVersion==='auto'
      ? ('v'+(oldNumber?Number(oldNumber[1])+1:(prior?Math.floor(now()):1)))
      : requestedVersion;
    if(!isVersion(version))return bad('invalid_patch_metadata');
    const len=Number(req.headers.get('content-length')||0);
    if(len>MAX_PACKAGE_BYTES)return bad('file_too_large',413);
    if(!req.body)return bad('empty_upload');
    // Cap memory and validate the EKPATCH\0 envelope before accepting.
    const bytes=await req.arrayBuffer();
    if(bytes.byteLength>MAX_PACKAGE_BYTES)return bad('file_too_large',413);
    if(bytes.byteLength<1)return bad('empty_upload');
    const magic=new Uint8Array(bytes,0,Math.min(8,bytes.byteLength));
    const ekMagic=[69,75,80,65,84,67,72,0];
    const legacyMagic=[51,49,48,53,80,65,84,67]; // 3105PAT (legacy 3105PATCH envelope)
    const isEKPatch=bytes.byteLength>=8&&ekMagic.every((n,i)=>magic[i]===n);
    const is3105Patch=bytes.byteLength>=9&&legacyMagic.every((n,i)=>magic[i]===n)&&magic[8]===72;
    const isKnownPatchPackage=isEKPatch||is3105Patch;
    if(payloadFormat==='ekpatch'&&(bytes.byteLength<16||!isKnownPatchPackage))return bad('invalid_patch_format');
    if(payloadFormat==='raw'&&isKnownPatchPackage)return bad('expected_direct_binary_not_ekpatch');
    const sha256=hex(await crypto.subtle.digest('SHA-256',bytes));
    const objectKey='patches/'+id+'/'+crypto.randomUUID()+(payloadFormat==='raw'?'.bin':'.ekpatch');
    await env.PATCH_KV.put(objectKey, bytes);

    const time=now();
    try{
      await env.DB.prepare(`INSERT INTO cloud_patches
        (id,name,version,object_key,sha256,byte_size,updated_at,enabled,payload_format)
        VALUES (?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,version=excluded.version,object_key=excluded.object_key,
        sha256=excluded.sha256,byte_size=excluded.byte_size,updated_at=excluded.updated_at,enabled=1,
        payload_format=excluded.payload_format`)
      .bind(id,name,version,objectKey,sha256,bytes.byteLength,time,payloadFormat).run();
    }catch(e){await env.PATCH_KV.delete(objectKey);throw e;}
    if(prior&&prior.object_key!==objectKey){
      try{await env.PATCH_KV.delete(prior.object_key);}catch(e){console.warn('KV old object cleanup failed',id);}
    }
    return respond({ok:true,patch:{id,name,version,sha256,byte_size:bytes.byteLength,enabled:true,payload_format:payloadFormat}},201);
  }
  if(req.method==='PATCH'){
    let data;
    try{data=await req.json();}catch{return bad('invalid_json');}
    if(typeof data.enabled!=='boolean')return bad('invalid_enabled');
    const row=await env.DB.prepare('UPDATE cloud_patches SET enabled=?,updated_at=? WHERE id=? RETURNING id')
      .bind(data.enabled?1:0,now(),id).first();
    return row?respond({ok:true}):bad('not_found',404);
  }
  if(req.method==='DELETE'){
    const row=await env.DB.prepare('DELETE FROM cloud_patches WHERE id=? RETURNING object_key').bind(id).first();
    if(!row)return bad('not_found',404);
    try{await env.PATCH_KV.delete(row.object_key);}catch{console.warn('KV delete cleanup failed',id);}
    return respond({ok:true,deleted:true});
  }
  return bad('method_not_allowed',405);
}
