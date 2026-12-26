import {appendFileSync,mkdirSync,readdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

// No request objects, messages, identifiers, header values, paths or user fields.
const events=new Set(['auth_denied','access_denied','rate_limited','session_created','session_rotated',
 'registration_issued','recovery_issued','account_recovered','logout','installation_deleted','invite_created','invite_revoked','guardian_verified','journey_started',
 'journey_stopped','delivery_failed','delivery_unknown','delivery_unavailable','service_ready','service_stopping',
 'storage_failure','worker_failure','request_failed','backup_failed','traffic_warning','volume_warning']);
const successful=new Map([
 ['POST /v1/recovery/issue','recovery_issued'],['POST /v1/recovery/confirm','account_recovered'],
 ['POST /v1/registration','registration_issued'],['POST /delete-account','installation_deleted'],
 ['POST /v1/sessions','session_created'],['POST /v1/sessions/refresh','session_rotated'],
 ['POST /v1/sessions/logout-all','logout'],['POST /v1/installation/delete','installation_deleted'],
 ['POST /v1/trips','journey_started'],['POST /v1/trips/:id/end','journey_stopped'],
 ['POST /v1/trips/:id/share','invite_created'],['DELETE /v1/trips/:id/share','invite_revoked'],
 ['POST /share/:token/verify','guardian_verified']
]);
export function monitoring(app,c,now,sink){
 const days=Number(c.AUDIT_RETENTION_DAYS||14),dir=c.AUDIT_DIR;
 if(!Number.isInteger(days)||days<1||days>365)throw Error('Invalid audit retention.');
 if(dir)mkdirSync(dir,{recursive:true,mode:0o700});
 let lastDay='',minute=-1,count=0,failures=0;
 function emit(event){
  if(!events.has(event))return;
  const time=now(),day=new Date(time).toISOString().slice(0,10);
  const line=JSON.stringify({event,at:new Date(time).toISOString()});
  try{
   if(sink)sink(line);
   if(dir){
    if(day!==lastDay){
     for(const name of readdirSync(dir)){
      const match=/^security-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
      if(match&&Date.parse(match[1])<Date.parse(day)-(days-1)*86400000)unlinkSync(join(dir,name));
     }
     lastDay=day;
    }
    appendFileSync(join(dir,'security-'+day+'.jsonl'),line+'\n',{mode:0o600});
   }
   if(c.NODE_ENV==='production'&&['volume_warning','traffic_warning','storage_failure','worker_failure','delivery_failed','delivery_unknown'].includes(event))console.warn(line);
  }catch{console.error('security_event_write_failed');}
 }
 app.addHook('onReady',async()=>emit('service_ready'));
 app.addHook('onClose',async()=>emit('service_stopping'));
 app.addHook('onResponse',async(req,reply)=>{
  const m=Math.floor(now()/60000);
  if(minute!==m){minute=m;count=0;failures=0;}
  if(++count===600)emit('volume_warning');
  const status=reply.statusCode,route=req.routeOptions?.url||'';
  if(status===429)emit('rate_limited');
  else if(status===401||status===403||status===404){
   emit(status===401||route.startsWith('/v1/sessions')?'auth_denied':'access_denied');
   if(++failures===10)emit('traffic_warning');
  }else if(status>=500)emit('request_failed');
  else if(status<300)emit(successful.get(req.method+' '+route));
 });
 return emit;
}
