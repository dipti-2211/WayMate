import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {ApiError} from './providers.js';
const hash=value=>createHash('sha256').update(value).digest('hex');
const opaque=()=>randomBytes(32).toString('hex');
const valid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const accessLife=3600000, refreshLife=30*86400000;
const denied=()=>new ApiError('UNAUTHORIZED','Reconnect to the service.',401);
export function installSessions(app,{config,store,now}){
 const failures=new Map();
 const publicSignup=config.PUBLIC_SIGNUP_ENABLED==='true';
 const personalId=code=>hash('waymate-personal-v1:'+code);
 const recoveryId=code=>hash('waymate-recovery-v1:'+code);
 async function verifyCode(req,{owner,personalOnly=false,activate=false}={}){
  const key=req.clientAddress,prior=failures.get(key),at=now();
  if(prior?.until>at)throw new ApiError('RATE_LIMITED','Please try again later.',429);
  const value=req.body?.enrollment_code;
  const personal=typeof value==='string'&&/^wm1_[A-Za-z0-9_-]{32}$/.test(value);
  const id=personal?personalId(value):null;
  const existing=id&&await store.get('identity',id);
  const pending=activate&&publicSignup&&id&&!existing&&await store.get('registration',id);
  const identity=existing||(pending?.expires_at_ms>at?pending:null);
  // A pilot code is never valid for a personal account or an internet deletion request.
  const pilot=!personalOnly&&!personal&&(!publicSignup||owner)&&
    (!owner||!(await store.list('identity',owner)).length);
  if(pilot&&(!config.ENROLLMENT_CODE||config.ENROLLMENT_CODE.trim().length<16))
   throw new ApiError('ENROLLMENT_DISABLED','Service enrollment is unavailable.',503);
  const matches=pilot&&typeof value==='string'&&timingSafeEqual(Buffer.from(hash(value)),Buffer.from(hash(config.ENROLLMENT_CODE)));
  if(!matches&&(!identity||(owner&&identity.owner!==owner))){
   const n=prior&&at-prior.until<600000?Math.min(prior.n+1,8):1;
   failures.set(key,{n,until:at+Math.min(60000,500*2**(n-1))});
   if(failures.size>4096)failures.delete(failures.keys().next().value);
   throw new ApiError('ENROLLMENT_REQUIRED','Check your access code.',403);
  }
  failures.delete(key);
  if(pending){
   await store.remove('registration',id);
   await store.put('identity',{id,owner:identity.owner,created_at_ms:at});
  }
  return identity?.owner||owner||randomUUID();
 }
 app.post('/v1/registration',async req=>{
  if(!publicSignup)throw new ApiError('REGISTRATION_DISABLED','Registration unavailable.',403);
  if(req.body?.accept!==true)throw new ApiError('CONSENT_REQUIRED','Review the privacy policy first.',400);
  return store.atomic(async ()=>{
   const at=now();
   await store.purgeRegistrations(at);
   if(await store.registrationCount()>=500)
    throw new ApiError('RATE_LIMITED','Registration is busy. Try again later.',429,true);
   const code='wm1_'+randomBytes(24).toString('base64url');
   await store.put('registration',{id:personalId(code),owner:randomUUID(),expires_at_ms:at+1800000});
   return {personal_code:code,expires_in_seconds:1800};
  });
 });
 async function issue(owner,until){
  const access=opaque(),refresh=opaque(),at=now(),expires=Math.min(at+accessLife,until);
  const id=hash(access),refreshId=hash(refresh);
  await store.put('session',{id,owner,retention_from_ms:store.retention?at:0,expires_at_ms:expires,refresh_id:refreshId});
  await store.put('refresh',{id:refreshId,owner,retention_from_ms:store.retention?at:0,access_id:id,expires_at_ms:until});
  return {session_token:access,refresh_token:refresh,installation_id:owner,expires_in_seconds:Math.floor((expires-at)/1000)};
 }
 async function auth(req){
  const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const row=token&&await store.get('session',hash(token));
  if(!row||row.expires_at_ms<=now())throw denied();
  req.owner=row.owner;
 }
 async function revoke(owner){
  for(const kind of ['session','refresh','share','guardian'])for(const row of await store.list(kind,owner))await store.remove(kind,row.id);
 }
 app.post('/v1/sessions',async req=>{
  return store.atomic(async ()=>{
   const owner=await verifyCode(req,{activate:true});
   if(req.body?.expected_installation_id&&owner!==req.body.expected_installation_id)throw denied();
   return issue(owner,now()+refreshLife);
  });
 });
 app.post('/v1/sessions/refresh',async req=>store.atomic(async ()=>{
  const token=req.body?.refresh_token;
  const row=valid(token)&&await store.get('refresh',hash(token));
  if(!row||row.expires_at_ms<=now()||(await store.get('session',row.access_id))?.refresh_id!==row.id)throw denied();
  await store.remove('refresh',row.id);await store.remove('session',row.access_id);
  return issue(row.owner,row.expires_at_ms);
 }));
 async function requireIdle(owner){
  if((await store.list('trip',owner)).some(t=>!['COMPLETED','CANCELLED'].includes(t.state))||
    (await store.list('sos',owner)).some(s=>!s.cancelled&&s.status==='CONTACTING'))
   throw new ApiError('ACTIVE_TRIP_EXISTS','Finish active journeys and alerts first.',409);
 }
 async function clearRecovery(owner){
  for(const kind of ['recovery','replacement']){
   for(const row of await store.list(kind,owner))await store.remove(kind,row.id);
  }
 }
 async function recoveryOwner(req){
  const code=req.body?.backup_code;
  const row=typeof code==='string'&&/^wmr_[A-Za-z0-9_-]{32}$/.test(code)&&await store.get('recovery',recoveryId(code));
  if(!row||row.expires_at_ms<=now()||
     (req.body.expected_installation_id&&req.body.expected_installation_id!==row.owner))throw denied();
  return row.owner;
 }
 // An existing session alone cannot mint a backup. Never persist a raw code.
 app.post('/v1/recovery/issue',{preHandler:auth},async req=>store.atomic(async ()=>{
  await verifyCode(req,{owner:req.owner,personalOnly:true});
  await requireIdle(req.owner);
  const backup='wmr_'+randomBytes(24).toString('base64url'),expires=now()+365*86400000;
  await clearRecovery(req.owner);
  await store.put('recovery',{id:recoveryId(backup),owner:req.owner,expires_at_ms:expires});
  return {backup_code:backup,expires_at_ms:expires};
 }));
 // Preparation does not invalidate the current credentials. The user saves the
 // replacement before committing, so a lost response cannot strand the account.
 app.post('/v1/recovery/prepare',async req=>store.atomic(async ()=>{
  const owner=await recoveryOwner(req);
  await requireIdle(owner);
  for(const old of await store.list('replacement',owner))await store.remove('replacement',old.id);
  const code='wm1_'+randomBytes(24).toString('base64url');
  await store.put('replacement',{id:personalId(code),owner,expires_at_ms:now()+600000});
  return {personal_code:code,expires_in_seconds:600};
 }));
 app.post('/v1/recovery/confirm',async req=>store.atomic(async ()=>{
  const owner=await recoveryOwner(req),code=req.body?.personal_code;
  const replacement=typeof code==='string'&&/^wm1_[A-Za-z0-9_-]{32}$/.test(code)&&await store.get('replacement',personalId(code));
  if(!replacement||replacement.owner!==owner||replacement.expires_at_ms<=now())throw denied();
  await requireIdle(owner);
  const old=await store.list('identity',owner);
  if(old.length!==1)throw denied();
  await revoke(owner);await clearRecovery(owner);
  await store.remove('identity',old[0].id);
  await store.put('identity',{id:replacement.id,owner,created_at_ms:old[0].created_at_ms,rotated_at_ms:now()});
  return {status:'RECOVERED'};
 }));
 app.post('/v1/sessions/logout-all',{preHandler:auth},async req=>store.atomic(async ()=>{
  await requireIdle(req.owner);await revoke(req.owner);return {status:'REVOKED'};
 }));
 async function erase(owner,confirmation){
  if(confirmation!=='DELETE_MY_INSTALLATION')throw new ApiError('CONFIRM_REQUIRED','Confirm deletion.',400);
  return store.atomic(async ()=>{
   await requireIdle(owner);
   await store.deleteOwner(owner);
   return {status:'DELETED'};
  });
 }
 app.post('/v1/installation/delete',{preHandler:auth},async req=>{
  await verifyCode(req,{owner:req.owner});
  return erase(req.owner,req.body?.confirm);
 });
 app.post('/delete-account',async(req,reply)=>{
  if(!req.headers.origin||req.headers.origin!==config.PUBLIC_BASE_URL?.replace(/\/$/,''))
   throw new ApiError('ORIGIN_DENIED','Use the deletion page on this service.',403);
  try{
   const owner=await verifyCode(req,{personalOnly:true});
   await erase(owner,req.body?.confirm);
  }catch(error){
   if(!(error instanceof ApiError))throw error;
   return reply.code(error.status).type('text/plain').send(error.message+' No data was deleted. Return to the WayMate deletion page to try again.');
  }
  return reply.type('text/plain').send('WayMate server data deleted. Local copies on your phone and records already sent to providers are separate.');
 });
 return auth;
}
