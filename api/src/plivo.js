import {createHmac,timingSafeEqual} from 'node:crypto';
import {ApiError} from './providers.js';
import {voiceAlertMessage} from './alert_messages.js';

const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const phone=/^\+[1-9]\d{7,14}$/;
const base=c=>c.PUBLIC_BASE_URL?.replace(/\/$/,'');
const path=(id,step)=>'/v1/provider/plivo/'+id+'/'+step;
export function approvals(c){
  try{
    const entries=Object.entries(JSON.parse(c.PLIVO_APPROVED_CONTACTS||'{}'));
    return new Map(entries.filter(([id,numbers])=>uuid.test(id)&&Array.isArray(numbers)&&
      numbers.length>0&&numbers.length<=10&&numbers.every(n=>typeof n==='string'&&phone.test(n))));
  }catch{return new Map();}
}
export function plivoReady(c){
  return c.SOS_CHANNEL==='voice'&&c.VOICE_PROVIDER==='plivo'&&c.LIVE_ALERTS_ENABLED==='true'&&
    /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(base(c))&&
    /^[A-Za-z0-9]{8,64}$/.test(c.PLIVO_AUTH_ID||'')&&
    Boolean(c.PLIVO_AUTH_TOKEN?.trim())&&phone.test(c.PLIVO_FROM_NUMBER)&&approvals(c).size>0;
}
export function approved(c,a){
  return plivoReady(c)&&!!approvals(c).get(a.owner)?.includes(a.contact.phone);
}

export async function declined(store,owner,phone){
  return (await store.get('voice_preferences',owner))?.declined.includes(phone)===true;
}

export async function dial(c,a,send=fetch){
  const url=step=>base(c)+path(a.id,step);
  const body={from:c.PLIVO_FROM_NUMBER.slice(1),to:a.contact.phone.slice(1),
    answer_url:url('answer'),ring_url:url('ring'),hangup_url:url('end'),
    answer_method:'POST',ring_method:'POST',hangup_method:'POST',ring_timeout:30,time_limit:120};
  const authorization='Basic '+Buffer.from(c.PLIVO_AUTH_ID+':'+c.PLIVO_AUTH_TOKEN).toString('base64');
  try{
    const response=await send('https://api.plivo.com/v1/Account/'+c.PLIVO_AUTH_ID+'/Call/',{
      method:'POST',headers:{authorization,'content-type':'application/json'},body:JSON.stringify(body),
      signal:AbortSignal.timeout(10000),redirect:'error'});
    if(response.status>=400&&response.status<500&&response.status!==408)return {status:'FAILED'};
    const request=response.ok&&(await response.json()).request_uuid;
    if(uuid.test(request))return {status:'REQUESTED',request};
  }catch{ /* The carrier may have accepted the call. Never redial this attempt. */ }
  return {status:'REQUEST_UNKNOWN'};
}

// Plivo V3 POST with no query parameters. Always sign the configured public
// origin, never Host or forwarded headers. Keep nonce receipts out of API results.
function verify(req,c){
  const nonce=req.headers['x-plivo-signature-v3-nonce'];
  const deny=()=>{throw new ApiError('UNAUTHORIZED','Invalid voice callback.',403);};
  if(!plivoReady(c)||!nonce||nonce.length>128||!req.body||
     !req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')||
     req.raw.url!==path(req.params.id,req.params.step))deny();
  const fields=Object.keys(req.body).sort().map(k=>k+req.body[k]).join('');
  const signature=createHmac('sha256',c.PLIVO_AUTH_TOKEN)
    .update(base(c)+req.raw.url+'?'+fields+'.'+nonce).digest('base64');
  const supplied=String(req.headers['x-plivo-signature-v3']||'').split(',');
  if(!supplied.some(s=>Buffer.byteLength(s.trim())===signature.length&&
    timingSafeEqual(Buffer.from(s.trim()),Buffer.from(signature))))deny();
  return nonce;
}
const speak=text=>'<Speak voice="Polly.Raveena" language="en-IN">'+
  text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</Speak>';
const xml=content=>'<Response>'+content+'<Hangup/></Response>';
export function registerPlivo(app,{config:c,store,now,updateAttempt}){
  app.post('/v1/provider/plivo/:id/:step',async(req,reply)=>store.atomic(async ()=>{
    const nonce=verify(req,c),{id,step}=req.params,b=req.body;
    const a=await store.get('attempt',id),s=a&&await store.get('sos',a.incident_id);
    const invalid=()=>{throw new ApiError('INVALID_CALLBACK','Voice call unavailable.',409);};
    if(!a||a.provider!=='plivo'||a.mode!=='LIVE'||!approved(c,a)||await declined(store,a.owner,a.contact.phone)||!s||
       !['DISPATCHING','REQUESTED','REQUEST_UNKNOWN','RINGING','IN_PROGRESS'].includes(a.status)||
       s.cancelled||s.status!=='CONTACTING'||now()-a.created_at_ms>180000||
       !uuid.test(b.CallUUID)||a.provider_id&&a.provider_id!==b.CallUUID||
       b.To?.replace(/^\+/,'')!==a.contact.phone.slice(1)||
       b.From?.replace(/^\+/,'')!==c.PLIVO_FROM_NUMBER.slice(1)||
       b.RequestUUID&&a.request_id&&b.RequestUUID!==a.request_id)invalid();
    const record=await store.get('plivo_receipt',id)||{id,owner:a.owner,nonces:[]};
    if(record.nonces.includes(nonce)||record.nonces.length>=24)invalid();
    record.nonces.push(nonce);
    const update=async status=>{await store.put('plivo_receipt',record);await updateAttempt(a,status,b.CallUUID);};
    if(step==='end'){
      const status=new Map([['busy','BUSY'],['failed','FAILED'],['no-answer','NO_ANSWER'],['cancel','CANCELLED']]);
      await update(status.get(b.CallStatus)||'COMPLETED_UNCONFIRMED');return {status:'ok'};
    }
    if(step==='ring'){await update('RINGING');return {status:'ok'};}
    reply.type('application/xml');
    const prompt=(next,text)=>xml('<GetDigits action="'+base(c)+path(id,next)+
      '" method="POST" numDigits="1" timeout="8" retries="1">'+speak(text)+'</GetDigits>');
    if(step==='answer'){
      await update('IN_PROGRESS');
      return prompt('listen','This is an automated Waymate safety alert. If you are the trusted contact, press 1 to hear private location details. To stop calls from this traveller, press 9.');
    }
    if(a.status!=='IN_PROGRESS'||!['listen','ack'].includes(step))invalid();
    if(b.Digits==='9'){
      const preferences=await store.get('voice_preferences',a.owner)||{id:a.owner,owner:a.owner,declined:[]};
      preferences.declined.push(a.contact.phone);
      await store.put('voice_preferences',preferences);
      a.unavailable_reason='This contact declined automated calls.';
      await update('UNAVAILABLE');
      return xml(speak('Automated Waymate calls from this traveller have been stopped.'));
    }
    if(b.Digits!=='1'){await update('IN_PROGRESS');return xml(speak('No acknowledgement was recorded.'));}
    if(step==='listen'){
      record.listened=true;await update('IN_PROGRESS');
      return prompt('ack',voiceAlertMessage(s,now(),true));
    }
    if(!record.listened)invalid();
    await update('ACKNOWLEDGED');
    return xml(speak('Thank you. Receipt recorded. Please call your contact now.'));
  }));
}
