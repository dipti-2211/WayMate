import {RetentionStore} from './retention.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import {codec,keyBytes} from './sealed.js';

// Keep contact details and locations inside the existing authenticated ciphertext.
// Only the next time a worker has to inspect a record is indexed separately.
export function workAt(kind,item){
 const times=[];
 const add=time=>{if(Number.isSafeInteger(time))times.push(time);};
 if(kind==='trip'&&!['CANCELLED','COMPLETED'].includes(item.state)){
  if(item.state==='ACTIVE'&&item.check_in?.status==='SCHEDULED')add(item.check_in.prompt_at_ms);
  if(item.state==='CHECK_IN_PENDING'&&item.check_in?.status==='PENDING')add(item.check_in.deadline_ms);
  if(item.mode==='LIVE'&&item.battery_watch?.state==='ARMED')add(item.battery_watch.deadline_ms);
 }
 if(kind==='battery_demo'){
  add(item.expires_at_ms);
  if(item.state==='ARMED')add(item.deadline_ms);
 }
 if(kind==='sms_attempt'&&['QUEUED','DISPATCHING'].includes(item.status))add(0);
 if(kind==='attempt'&&['QUEUED','RINGING','DISPATCHING','REQUESTED','IN_PROGRESS','REQUEST_UNKNOWN'].includes(item.status))add(0);
 if(kind==='sos'&&item.sos_channel==='sms'&&item.status==='CONTACTING')add(item.created_at_ms+900001);
 return times.length?Math.min(...times):null;
}

export function postgresOptions(config){
 const url=new URL(config.DATABASE_URL);
 if(!['postgresql:','postgres:'].includes(url.protocol)||!url.username||!url.password||!url.hostname||
    !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname)||url.hash||url.search)
  throw Error('Expected a plain Postgres connection URI with credentials and no query string.');
 return {host:url.hostname,port:Number(url.port||5432),database:url.pathname.slice(1),
  username:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
  ssl:{rejectUnauthorized:true,...(config.PG_CA_CERT?{ca:config.PG_CA_CERT.replaceAll('\\n','\n')}:{})},
  prepare:false,max:4,connect_timeout:10,idle_timeout:25,connection:{application_name:'waymate'}};
}

export async function openPostgres(config){
 const {default:postgres}=await import('postgres');
 const pool=postgres(postgresOptions(config));
 return connectPool(pool,config);
}

export async function connectPool(pool,config){
 const client=sql=>({query:(query,values=[])=>sql.unsafe(query,values),
  transaction:fn=>sql.begin(tx=>fn(client(tx))),close:()=>pool.end({timeout:5})});
 const store=new PostgresStore(client(pool),config);
 try{await store.initialize();return store;}catch(e){await store.close();throw e;}
}

export class PostgresStore extends RetentionStore {
 context=new AsyncLocalStorage();
 constructor(client,config){
  super();
  this.client=client;
  keyBytes(config.DATA_KEY);
  this.codec=codec(config.DATA_KEY);
  this.retention=Number(config.RETENTION_DAYS||0);
  if(!Number.isSafeInteger(this.retention)||this.retention<0||this.retention>3650)throw Error('Invalid retention period.');
 }
 async initialize(){
  await this.atomic(async()=>{
   const [state]=await this.query('SELECT key_check FROM waymate_private.state WHERE singleton AND schema_version=1');
   if(!state)throw Error('Missing WayMate schema.');
   const context=['state','key_check'];
   if(state.key_check===null){
    const [row]=await this.query('SELECT EXISTS(SELECT FROM waymate_private.records) OR EXISTS(SELECT FROM waymate_private.commands) AS populated');
    if(row.populated)throw Error('Key check missing for populated store.');
    await this.query('UPDATE waymate_private.state SET key_check=$1 WHERE singleton',[this.codec.encode('WayMate',context)]);
   }else if(this.codec.decode(state.key_check,context)!=='WayMate')throw Error('Incorrect storage key.');
  });
 }
 query(sql,args=[]){return (this.context.getStore()?.client??this.client).query(sql,args);}
 async atomic(fn){
  if(this.context.getStore())return fn();
  const after=[];
  const result=await this.client.transaction(async client=>{
   // A short transaction lock orders commands, timeouts and replays across API instances.
   await client.query("SET LOCAL lock_timeout='5s'");
   const rows=await client.query('SELECT singleton FROM waymate_private.state WHERE singleton FOR UPDATE');
   if(rows.length!==1)throw Error('Missing WayMate state.');
   return this.context.run({client,after},fn);
  });
  for(const work of after)void Promise.resolve().then(work).catch(()=>{});
  return result;
 }
 afterCommit(work){
  const tx=this.context.getStore();
  if(tx)tx.after.push(work);
  else void Promise.resolve().then(work).catch(()=>{});
 }
 async ping(){await this.query('SELECT 1 FROM waymate_private.state');}
 decode(kind,r){return this.codec.decode(r.data,['record',kind,r.id,r.owner]);}
 async get(kind,id){
  if(id==null)return null;
  const [row]=await this.query('SELECT id,owner,data FROM waymate_private.records WHERE kind=$1 AND id=$2',[kind,id]);
  return row?this.decode(kind,row):null;
 }
 async put(kind,item,owner=item.owner){
  if(!owner||owner!==item.owner)throw Error('Invalid record owner.');
  const encoded=this.codec.encode(item,['record',kind,item.id,owner]);
  const rows=await this.query(`INSERT INTO waymate_private.records AS existing (kind,id,owner,data,work_at)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(kind,id) DO UPDATE
   SET data=excluded.data, work_at=excluded.work_at WHERE existing.owner=excluded.owner RETURNING id`,
   [kind,item.id,owner,encoded,workAt(kind,item)]);
  if(!rows.length)throw Error('Record owner mismatch.');
  return item;
 }
 async list(kind,owner){
  const rows=owner===undefined?await this.query('SELECT id,owner,data FROM waymate_private.records WHERE kind=$1',[kind])
   :await this.query('SELECT id,owner,data FROM waymate_private.records WHERE kind=$1 AND owner=$2',[kind,owner]);
  return rows.map(r=>this.decode(kind,r));
 }
 async hasWork(at){
  const rows=await this.query('SELECT 1 FROM waymate_private.records WHERE work_at <= $1 LIMIT 1',[at]);
  return rows.length>0;
 }
 async due(kind,at){
  const rows=await this.query('SELECT id,owner,data FROM waymate_private.records WHERE kind=$1 AND work_at<=$2',[kind,at]);
  return rows.map(r=>this.decode(kind,r));
 }
 async remove(kind,id){await this.query('DELETE FROM waymate_private.records WHERE kind=$1 AND id=$2',[kind,id]);}
 async registrationCount(){return Number((await this.query("SELECT count(*) AS n FROM waymate_private.records WHERE kind='registration'"))[0].n);}
 async deleteOwner(owner){
  await this.query('DELETE FROM waymate_private.commands WHERE owner=$1',[owner]);
  await this.query('DELETE FROM waymate_private.records WHERE owner=$1',[owner]);
 }
 async commandRow(owner,key){return (await this.query('SELECT * FROM waymate_private.commands WHERE owner=$1 AND key=$2',[owner,key]))[0];}
 response(row){return this.codec.decode(row.response,['command',row.owner,row.key,row.body_hash]);}
 async cacheCommand(owner,key,hash,result){
  const response=this.codec.encode(result,['command',owner,key,hash]);
  await this.query('INSERT INTO waymate_private.commands(owner,key,body_hash,response) VALUES($1,$2,$3,$4)',[owner,key,hash,response]);
 }
 async removeReplies(owner,ids,tripId){
  for(const row of await this.query('SELECT * FROM waymate_private.commands WHERE owner=$1',[owner])){
   const result=this.response(row);
   if(ids.has(result?.id)||(tripId&&result?.trip_id===tripId))
    await this.query('DELETE FROM waymate_private.commands WHERE owner=$1 AND key=$2',[owner,row.key]);
  }
 }
 async close(){await this.client.close();}
}
