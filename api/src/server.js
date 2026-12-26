import {openPostgres} from './postgres_store.js';
import {buildApp} from './app.js';
import {validateRuntime} from './boundary.js';
process.umask(0o077);
try{
 const config={...process.env};
 if(config.RENDER==='true'&&!config.PUBLIC_BASE_URL)config.PUBLIC_BASE_URL=config.RENDER_EXTERNAL_URL;
 if((config.DATABASE_URL||config.NODE_ENV==='production')&&!config.STORAGE_BACKEND)config.STORAGE_BACKEND='supabase';
 validateRuntime(config);
 const store=config.STORAGE_BACKEND==='supabase'?await openPostgres(config):undefined;
 const app=buildApp({store,closeStore:true,config:{...config,
  INCIDENT_DATA_PATH:process.env.INCIDENT_DATA_PATH||new URL('../../evidence/kolkata/reports.v4.json',import.meta.url),
  WALKING_DATA_PATH:process.env.WALKING_DATA_PATH||new URL('../../evidence/kolkata/environment/walking.v1.json',import.meta.url)
 }});
 if(store)await app.tick(); // Reconcile persisted deadlines immediately on a cold start.
 await app.listen({port:Number(process.env.PORT||8787),host:process.env.HOST||'127.0.0.1'});
 console.log('Waymate API ready');
 let closing=false;
 async function shutdown(){
  if(closing)return;
  closing=true;
  try{await app.close();}catch{console.error('Graceful shutdown failed');process.exitCode=1;}
 }
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,shutdown);
}catch{
 console.error('API failed to start. Check configuration, storage and port.');
 process.exit(1);
}
