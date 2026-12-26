// Read-only account check. Never place a call or fetch any recipient records.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {approvals} from '../api/src/plivo.js';

export async function verifyPlivo(c,request=fetch){
 const id=c.PLIVO_AUTH_ID,token=c.PLIVO_AUTH_TOKEN,number=c.PLIVO_FROM_NUMBER;
 if(c.VOICE_PROVIDER!=='plivo'||!/^[a-zA-Z0-9]{8,64}$/.test(id||'')||!token?.trim()||
    !/^\+91[1-9]\d{9}$/.test(number||''))return 'INCOMPLETE_INDIA_CONFIGURATION';
 const account='https://api.plivo.com/v1/Account/'+id+'/';
 const headers={Authorization:'Basic '+Buffer.from(id+':'+token).toString('base64'),Accept:'application/json'};
 async function read(url){
  const r=await request(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers});
  if(!r.ok)return null;
  return r.json();
 }
 try{
  const profile=await read(account);
  if(!profile||profile.auth_id!==id)return 'ACCOUNT_UNCONFIRMED';
  if(profile.account_type!=='standard')return 'PRODUCTION_ACCOUNT_UNCONFIRMED';
  const sender=await read(account+'Number/'+number.slice(1)+'/');
  if(!sender||String(sender.number).replace(/^\+/,'')!==number.slice(1)||sender.voice_enabled!==true)
   return 'SENDER_VOICE_UNCONFIRMED';
  if(approvals(c).size===0)return 'NO_APPROVED_RECIPIENTS';
  return 'ACCOUNT_AND_VOICE_NUMBER_FOUND';
 }catch{return 'PROVIDER_UNREACHABLE_OR_INVALID';}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const result=await verifyPlivo(process.env);
 console.log(result);
 console.log('Read only. India KYC, use-case approval, recipient consent and delivery must be verified separately.');
 if(result!=='ACCOUNT_AND_VOICE_NUMBER_FOUND')process.exitCode=1;
}
