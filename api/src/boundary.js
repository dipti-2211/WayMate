import {postgresOptions} from './postgres_store.js';
import {sosChannel} from './delivery.js';
import {privacyContact} from './privacy.js';
import {isIP} from 'node:net';
import {ApiError} from './providers.js';
import {keyBytes} from './sealed.js';
import {approvals,plivoReady} from './plivo.js';

function origin(value){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&url.origin===value.replace(/\/$/,'')?url.origin:null;
 }catch{return null;}
}
function renderEdge(c){
 return c.RENDER==='true' && c.STORAGE_BACKEND==='supabase' &&
  /^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(c.RENDER_EXTERNAL_URL||'') &&
  c.PUBLIC_BASE_URL===c.RENDER_EXTERNAL_URL;
}
export function validateRuntime(c){
 const prod=c.NODE_ENV==='production';
 const channel=sosChannel(c);
 const pg=c.STORAGE_BACKEND==='supabase';
 if(c.STORAGE_BACKEND&&!['sqlite','supabase'].includes(c.STORAGE_BACKEND))throw Error('Unknown storage backend.');
 if((c.DATABASE_URL&&!pg)||(c.RENDER==='true'&&!pg))throw Error('PostgreSQL storage required.');
 if(pg){
  postgresOptions(c);
  keyBytes(c.DATA_KEY);
  if(channel!=='device'||c.WEB_PUSH_ENABLED==='true')throw Error('Supabase pilot supports device-only alerts.');
  if(prod&&!privacyContact(c))throw Error('Privacy contact required.');
 }
 if(c.PUBLIC_SIGNUP_ENABLED==='true'){
  if(!privacyContact(c)||!c.PUBLIC_BASE_URL||!Number.isInteger(Number(c.RETENTION_DAYS))||
     Number(c.RETENTION_DAYS)<1||Number(c.RETENTION_DAYS)>3650)throw Error('Public registration requires contact, origin and approved retention.');
  keyBytes(c.DATA_KEY);
 }else if(!c.ENROLLMENT_CODE||c.ENROLLMENT_CODE.trim().length<(prod?32:16))throw Error('Enrollment secret missing or too short.');
 if(c.PUBLIC_BASE_URL&&!origin(c.PUBLIC_BASE_URL))throw Error('Invalid HTTPS origin.');
 if(c.TRUSTED_PROXY_IP&&!isIP(c.TRUSTED_PROXY_IP))throw Error('Expected a single trusted proxy address.');
 if(prod){
  const host=new URL(origin(c.PUBLIC_BASE_URL)||'https://invalid').hostname;
  if(!host.includes('.')||isIP(host)||/(^|\.)(trycloudflare\.com|local|invalid|test|localhost|example\.com)$/.test(host))throw Error('Stable origin required.');
  if((!c.TRUSTED_PROXY_IP&&!renderEdge(c))||(!pg&&(!c.DATABASE_PATH?.startsWith('/data/')||c.DATABASE_PATH.includes('..'))))throw Error('Production storage or proxy missing.');
  keyBytes(c.DATA_KEY);
  if(!c.ORS_API_KEY?.trim())throw Error('Routing configuration required.');
  if(c.TRIAL_SYNC_VERIFIED_RECIPIENTS==='true')throw Error('Trial sync is limited to development.');
 }
 if(c.LIVE_ALERTS_ENABLED==='true'){
  if(channel==='sms'&&(c.VOICE_PROVIDER!=='twilio'||c.LIVE_SMS_ENABLED!=='true'))
   throw Error('SMS-only SOS requires the Twilio workflow and enabled cloud SMS.');
  if(c.VOICE_PROVIDER==='plivo'){
   if(!plivoReady(c)||c.LIVE_SMS_ENABLED==='true')throw Error('Incomplete Plivo settings.');
  }else{
   if(c.VOICE_PROVIDER!=='twilio'||!c.PUBLIC_BASE_URL||!c.TWILIO_AUTH_TOKEN||!c.TEST_RECIPIENT_ALLOWLIST||
      !c.N8N_WEBHOOK_URL?.startsWith('https://')||c.WORKER_TOKEN?.length<32||!c.WORKER_TOKEN)throw Error('Incomplete Twilio workflow settings.');
   if(prod&&!approvals({PLIVO_APPROVED_CONTACTS:c.APPROVED_CONTACTS}).size)throw Error('Per-installation approvals required.');
  }
 }
}
export function boundary(app,c,now){
 const publicOrigin=origin(c.PUBLIC_BASE_URL),prod=c.NODE_ENV==='production';
 const buckets=new Map();
 const schemas=new Map([
  ['/v1/trips/:id/locations',{latitude:{type:'number',minimum:-90,maximum:90},longitude:{type:'number',minimum:-180,maximum:180},
   timestamp_ms:{type:'integer',minimum:0},accuracy_meters:{type:'number',minimum:0,maximum:10000},sequence:{type:'integer'}}],
  ['/v1/trips/:id/contacts',{contacts:{type:'array',maxItems:10,items:{type:'object',required:['name','phone'],
   properties:{name:{type:'string',minLength:1,maxLength:80},phone:{type:'string',maxLength:40}}}}}],
  ['/share/:token/verify',{code:{type:'string',pattern:'^[0-9]{8}$'}}],
  ['/v1/sessions/refresh',{refresh_token:{type:'string',pattern:'^[a-f0-9]{64}$'}}]
 ]);
 app.addHook('onRoute',opts=>{
  const properties=schemas.get(opts.url);
  if(properties&&opts.method==='POST')opts.schema={body:{type:'object',required:Object.keys(properties),properties}};
 });
 app.addHook('onRequest',async(req,reply)=>{
  reply.headers({'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff',
    'x-frame-options':'DENY','x-robots-tag':'noindex, nofollow, noarchive','cross-origin-resource-policy':'same-origin',
    'permissions-policy':'camera=(), microphone=(), geolocation=()','content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"});
  const path=req.raw.url.split('?')[0],peer=req.raw.socket.remoteAddress;
  const proxied=Boolean(c.TRUSTED_PROXY_IP&&peer===c.TRUSTED_PROXY_IP);
  const render=renderEdge(c);
  const https=req.raw.socket.encrypted||((proxied||render)&&req.headers['x-forwarded-proto']==='https');
  if(prod&&path!=='/health'&&(!https||req.headers.host!==new URL(publicOrigin).host))
    throw new ApiError('HTTPS_REQUIRED','Use the configured HTTPS service.',403);
  if(https&&c.HSTS_ENABLED==='true')reply.header('strict-transport-security','max-age=31536000');
  // Android and carrier calls have no browser origin. Browser traffic is same-origin only.
  if(req.headers.origin!==undefined&&req.headers.origin!==publicOrigin)throw new ApiError('ORIGIN_DENIED','Origin denied.',403);
  const forwarded=req.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
  const client=(proxied||render)&&isIP(forwarded||'')?forwarded:req.ip;
  req.clientAddress=client;
  const category=path==='/v1/registration'?'register':path.startsWith('/v1/recovery/')?'recovery':['/v1/sessions','/delete-account'].includes(path)?'enroll':path.startsWith('/v1/provider/')?'callback':
    path.startsWith('/share/')&&req.method==='POST'?'guardian':path.startsWith('/share/')?'view':'api';
  const key=category+':'+client;
  let bucket=buckets.get(key);
  if(!bucket||now()>=bucket.until)bucket={count:0,until:now()+60000};
  bucket.count++;buckets.set(key,bucket);
  if(buckets.size>10000)buckets.delete(buckets.keys().next().value);
  const limit={register:4,recovery:4,enroll:12,callback:600,guardian:24,view:180,api:180}[category];
  if(bucket.count>limit){
   reply.header('retry-after',String(Math.ceil((bucket.until-now())/1000)));
   throw new ApiError('RATE_LIMITED','Too many requests. Try again shortly.',429,true);
  }
 });
 app.addHook('preValidation',async req=>{
  const body=req.body;
  if(body!==undefined&&(!body||typeof body!=='object'||Array.isArray(body)))throw new ApiError('INVALID_BODY','Expected a request object.');
  if(req.raw.url!=='/delete-account'&&!req.raw.url.startsWith('/v1/provider/')&&req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))
    throw new ApiError('UNSUPPORTED_MEDIA_TYPE','Use JSON for this request.',415);
 });
 app.setNotFoundHandler((req,reply)=>reply.code(404).send({code:'NOT_FOUND',message:'Resource unavailable.'}));
}
