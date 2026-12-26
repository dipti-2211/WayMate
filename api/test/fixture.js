import {randomBytes} from 'node:crypto';
import {buildApp as server} from '../src/app.js';
export const enrollment_code=randomBytes(32).toString('hex');
export function buildApp(options={}){
 const config={DATABASE_PATH:':memory:',LIVE_ALERTS_ENABLED:'false',TRIAL_SYNC_VERIFIED_RECIPIENTS:'false',...options.config};
 config.ENROLLMENT_CODE ||= enrollment_code;
 return server({...options,config});
}

export async function verifyInvitation(app,invite){
 const path=new URL(invite.url).pathname;
 const response=await app.inject({method:'POST',url:path+'/verify',payload:{code:invite.code}});
 if(response.statusCode!==200)throw Error('Invitation verification failed');
 return {authorization:'Bearer '+response.json().viewer};
}
