import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ApiError} from './providers.js';
import {privacyContact} from './privacy.js';
import {keyBytes} from './sealed.js';

// Only browser push services. Never request a visitor-supplied arbitrary URL.
const destinations=new Map([
 ['fcm.googleapis.com',/^\/(?:fcm|wp)\/send\/[A-Za-z0-9_:-]{16,1800}$/],
 ['updates.push.services.mozilla.com',/^\/wpush\/v[12]\/[A-Za-z0-9_=-]{16,1800}$/],
 ['web.push.apple.com',/^\/[A-Za-z0-9_-]{16,1800}$/]
]);
function endpoint(value){
 if(typeof value!=='string'||value.length>2000)return null;
 try{
  const url=new URL(value);
  if(value==='https://'+url.hostname+url.pathname&&destinations.get(url.hostname)?.test(url.pathname))return url;
 }catch{}
 return null;
}
const encode=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
function identity(config){
 if(config.WEB_PUSH_ENABLED!=='true')return null;
 keyBytes(config.DATA_KEY);
 const email=privacyContact(config);
 try{
  const key=createPrivateKey({key:Buffer.from(config.WEB_PUSH_PRIVATE_KEY,'base64'),format:'der',type:'pkcs8'});
  const jwk=createPublicKey(key).export({format:'jwk'});
  if(!email||jwk.crv!=='P-256'||jwk.kty!=='EC'||new URL(config.PUBLIC_BASE_URL).protocol!=='https:')throw Error();
  const publicKey=Buffer.concat([Buffer.of(4),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]).toString('base64url');
  return {publicKey,authorization(origin,now){
   // RFC 8292 VAPID. Node's crypto library produces the raw ES256 signature.
   const jwt=encode({typ:'JWT',alg:'ES256'})+'.'+encode({aud:origin,exp:Math.floor(now/1000)+3600,sub:'mailto:'+email});
   const signature=sign('sha256',Buffer.from(jwt),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
   return 'vapid t='+jwt+'.'+signature+', k='+publicKey;
  }};
 }catch{throw Error('Invalid web push configuration.');}
}
export function installGuardianPush(app,{config,store,now,sharing,audit,send=fetch}){
 const sender=identity(config);
 const script=readFileSync(new URL('./guardian-worker.js',import.meta.url),'utf8');
 app.get('/share/guardian-worker.js',async(req,reply)=>reply.type('application/javascript').send(script));
 app.get('/guardian-alert',async(req,reply)=>reply.type('text/html').send(
  '<!doctype html><meta name="viewport" content="width=device-width"><title>WayMate alert</title><h1>WayMate safety alert</h1><p>Check on your contact now. Return to your verified journey tab for details. If it closed, ask for a new invitation. An alert may arrive after cancellation.</p>'));
 function settings(share,trip){
  if(!sender||trip.mode!=='LIVE'||!share.phone)return null;
  return {key:sender.publicKey,enabled:Boolean(share.pushEndpoint),status:trip.sos_id&&share.pushIncident===trip.sos_id?share.pushStatus:null};
 }
 app.post('/share/:token/push',{bodyLimit:2400},async req=>store.atomic(async ()=>{
  const {share,trip}=await sharing.authorize(req);
  if(req.body?.enabled===false){
   delete share.pushEndpoint;
  }else{
   if(!settings(share,trip))throw new ApiError('UNAVAILABLE','Notifications unavailable.',409);
   const target=endpoint(req.body?.endpoint);
   if(req.body?.enabled!==true||!target)throw new ApiError('INVALID_PUSH','Unsupported notification service.');
   share.pushEndpoint=target.href;
  }
  await store.put('share',share);
  return {enabled:Boolean(share.pushEndpoint)};
 }));
 async function dispatch(id){
  const job=await store.atomic(async ()=>{
   const share=await store.get('share',id);
   if(!share?.pushEndpoint)return;
   const trip=await store.get('trip',share.trip_id);
   if(!share.verified||!sharing.usable(trip,share)||!settings(share,trip)){
    delete share.pushEndpoint;await store.put('share',share);return;
   }
   if(trip.state!=='SOS_ACTIVE'||!trip.sos_id||share.pushIncident===trip.sos_id)return;
   const sos=await store.get('sos',trip.sos_id);
   if(!sos||sos.mode!=='LIVE'||sos.owner!==share.owner||sos.trip_id!==trip.id||sos.cancelled||
      sos.sharing_stopped||sos.status==='ACKNOWLEDGED'||sos.status==='CANCELLED')return;
   const remaining=Math.min(share.expires_at_ms,sos.created_at_ms+120000)-now();
   const target=endpoint(share.pushEndpoint);
   if(!target||!(remaining>=1000)||sos.created_at_ms>now())return;
   // Reserve before networking. Avoid resending on a restart or an ambiguous response.
   // One browser may have verified several invitations to the same journey.
   const duplicate=(await store.list('share',share.owner)).find(other=>other.trip_id===trip.id&&
     other.pushIncident===sos.id&&other.pushEndpoint===share.pushEndpoint);
   if(duplicate){
    share.pushIncident=sos.id;share.pushStatus='UNCONFIRMED';await store.put('share',share);return;
   }
   share.pushIncident=sos.id;share.pushStatus='UNCONFIRMED';
   await store.put('share',share);
   return {target,incident:sos.id,ttl:Math.min(60,Math.floor(remaining/1000))};
  });
  if(!job)return;
  let status;
  try{
   // No payload. The service worker supplies fixed text even on a locked screen.
   const response=await send(job.target.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{Authorization:sender.authorization(job.target.origin,now()),TTL:String(job.ttl),Urgency:'high'}});
   status=response.status;
   await response.body?.cancel();
  }catch{}
  const accepted=status===201||status===202;
  if(!accepted)audit(status?'delivery_failed':'delivery_unknown');
  await store.atomic(async ()=>{
   const current=await store.get('share',id);
   if(current?.pushEndpoint!==job.target.href||current.pushIncident!==job.incident)return;
   current.pushStatus=accepted?'ACCEPTED':status?'FAILED':'UNCONFIRMED';
   if([404,410].includes(status))delete current.pushEndpoint;
   await store.put('share',current);
  });
 }
 async function tick(){
  if(!sender)return;
  const rows=(await store.list('share')).filter(row=>row.pushEndpoint);
  for(let i=0;i<rows.length;i+=8)await Promise.all(rows.slice(i,i+8).map(row=>dispatch(row.id)));
 }
 return {settings,tick};
}
