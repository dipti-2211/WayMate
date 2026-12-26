import {createHash,randomBytes,randomInt,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {ApiError} from './providers.js';

const digest=value=>createHash('sha256').update(value).digest('hex');
const newToken=()=>randomBytes(24).toString('hex');
const closed=()=>new ApiError('EXPIRED','Location sharing stopped.',410);
const denied=()=>new ApiError('VERIFICATION_REQUIRED','Check the separate code or request a new invitation.',403);
function codeFor(row,now){
 const code=String(randomInt(100000000)).padStart(8,'0');
 row.salt=newToken();
 row.proof=scryptSync(code,row.salt,32).toString('hex');
 row.code_until=Math.min(row.expires_at_ms,now+600000);
 return code;
}
export function installSharing(app,{config,store,now,smsConfigured}){
 const duration=Number(config.SHARE_TTL_MINUTES||120);
 if(!Number.isInteger(duration)||duration<1||duration>120)throw Error('Invalid share lifetime.');
 const usable=(t,row)=>t&&row&&row.owner===t.owner&&row.expires_at_ms>now()&&
   !['COMPLETED','CANCELLED'].includes(t.state)&&
   (!row.phone||t.contacts?.some(c=>c.phone===row.phone));
 async function invite(t,phone,cloud=false,incident=null){
  if(!config.PUBLIC_BASE_URL?.startsWith('https://'))throw new ApiError('SHARING_NOT_CONFIGURED','A public HTTPS connection is needed.',503);
  if(t.mode==='LIVE'&&(!phone||!t.contacts?.some(c=>c.phone===phone)))throw new ApiError('CONTACT_REQUIRED','Choose a synced Circle contact.',409);
  const token=newToken(),row={id:digest(token),owner:t.owner,trip_id:t.id,phone,cloud,incident,
   verified:false,attempts:0,expires_at_ms:now()+duration*60000,retention_from_ms:store.retention?now():0};
  const code=cloud?undefined:codeFor(row,now());
  await store.put('share',row);
  return {url:config.PUBLIC_BASE_URL.replace(/\/$/,'')+'/share/'+token,code,expires_at_ms:row.expires_at_ms};
 }
 async function lookup(token){
  const share=await store.get('share',digest(token)),trip=share&&await store.get('trip',share.trip_id);
  // Old bearer-only invitations have no verification state and cannot be upgraded by a visitor.
  if(typeof share?.verified!=='boolean'||!usable(trip,share))throw closed();
  return {share,trip};
 }
 async function authorize(req){
  const info=await lookup(req.params.token),key=req.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
  if(!key||!info.share.verified||digest(key)!==info.share.viewer)throw denied();
  return info;
 }
 app.post('/share/:token/code',async req=>store.atomic(async ()=>{
  const {share}=await lookup(req.params.token);
  if(!share.cloud||share.verified||share.requested||!await smsConfigured({phone:share.phone},share.owner))throw denied();
  const id=randomUUID();
  share.requested=id;await store.put('share',share);
  await store.put('sms_attempt',{id,owner:share.owner,trip_id:share.trip_id,share_id:share.id,
   contact:{phone:share.phone,name:'Guardian'},purpose:'VERIFY',mode:'LIVE',status:'QUEUED',
   created_at_ms:now(),updated_at_ms:now(),expires_at_ms:Math.min(share.expires_at_ms,now()+120000)});
  return {status:'QUEUED'};
 }));
 app.post('/share/:token/verify',async req=>{
  const grant=await store.atomic(async ()=>{
   const {share}=await lookup(req.params.token),code=req.body?.code;
   if(share.verified||!share.proof||share.attempts>=5||share.code_until<=now()||
      typeof code!=='string'||!/^\d{8}$/.test(code))return null;
   if(!timingSafeEqual(scryptSync(code,share.salt,32),Buffer.from(share.proof,'hex'))){
    share.attempts++;await store.put('share',share);return null;
   }
   const viewer=newToken();share.viewer=digest(viewer);share.verified=true;
   delete share.salt;delete share.proof;
   await store.put('share',share);
   return {viewer,expires_at_ms:share.expires_at_ms};
  });
  if(!grant)throw denied();
  return grant;
 });
 async function active(sms){
  const t=await store.get('trip',sms.trip_id),row=await store.get('share',sms.share_id);
  return usable(t,row)&&row.phone===sms.contact.phone&&row.owner===sms.owner&&
   (sms.purpose==='VERIFY'?row.requested===sms.id&&!row.verified&&sms.expires_at_ms>now():row.pending===sms.id);
 }
 async function message(sms,incident){
  if(sms.purpose==='VERIFY'||sms.purpose==='COMPANION'){
   if(!await active(sms))throw closed();
   const row=await store.get('share',sms.share_id);
   if(sms.purpose==='VERIFY'){
    const code=codeFor(row,now());await store.put('share',row);
    return 'Your Waymate one-time code is '+code+'. Valid for up to ten minutes. Do not forward.';
   }
   await store.remove('share',row.id);
   const link=await invite(await store.get('trip',sms.trip_id),sms.contact.phone,true);
   return 'Waymate: Follow this journey privately at '+link.url+' . Request your separate code on that page.';
  }
  if(incident?.trip_id&&!incident.sharing_stopped){
   const t=await store.get('trip',incident.trip_id);
   if(t?.contacts?.some(c=>c.phone===sms.contact.phone)&&!['COMPLETED','CANCELLED'].includes(t.state))
    return (await invite(t,sms.contact.phone,true,incident.id)).url;
  }
  return undefined;
 }
 async function revoke(t,match=()=>true){
  for(const link of await store.list('share',t.owner))if(link.trip_id===t.id&&match(link))await store.remove('share',link.id);
 }
 return {invite,authorize,active,message,revoke,duration,usable};
}
