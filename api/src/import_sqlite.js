// Run offline with writers paused. The source is opened read-only and is never removed.
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {codec} from './sealed.js';
import {openPostgres} from './postgres_store.js';

export async function importSqlite(path,target,oldKey){
 const source=new DatabaseSync(path,{readOnly:true});
 const reader=codec(oldKey);
 try{
  source.exec('BEGIN');
  if(source.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite integrity check failed.');
  const names=source.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  if(names.map(row=>row.name).join(',')!=='commands,records')throw Error('Unexpected source tables.');
  for(const [name,columns] of [['commands','owner,key,body_hash,response'],['records','kind,id,owner,data']]){
   if(source.prepare('PRAGMA table_info('+name+')').all().map(r=>r.name).join(',')!==columns)throw Error('Unexpected source columns.');
  }
  return await target.atomic(async()=>{
   const counts=async()=> (await target.query(`SELECT
     (SELECT count(*)::int FROM waymate_private.records) AS records,
     (SELECT count(*)::int FROM waymate_private.commands) AS commands`))[0];
   const start=await counts();
   if(start.records||start.commands)throw Error('Destination must be empty.');
   let records=0,commands=0;
   for(const row of source.prepare('SELECT * FROM records').iterate()){
    const item=reader.decode(row.data,['record',row.kind,row.id,row.owner]);
    if(item.id!==row.id||item.owner!==row.owner)throw Error('Invalid source owner or ID.');
    await target.put(row.kind,item);
    if(!isDeepStrictEqual(item,await target.get(row.kind,row.id)))throw Error('Record mismatch.');
    records++;
   }
   for(const row of source.prepare('SELECT * FROM commands').iterate()){
    const result=reader.decode(row.response,['command',row.owner,row.key,row.body_hash]);
    await target.cacheCommand(row.owner,row.key,row.body_hash,result);
    const copy=await target.commandRow(row.owner,row.key);
    if(copy.body_hash!==row.body_hash||!isDeepStrictEqual(result,target.response(copy)))throw Error('Reply mismatch.');
    commands++;
   }
   const end=await counts();
   if(records!==end.records||commands!==end.commands)throw Error('Count mismatch.');
   return {records,commands};
  });
 }finally{source.close();}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 let target;
 try{
  if(!process.argv[2]||!process.env.DATABASE_URL)throw Error();
  target=await openPostgres(process.env);
  const counts=await importSqlite(process.argv[2],target,process.env.SQLITE_DATA_KEY||process.env.DATA_KEY);
  console.log('Verified and committed',counts.records,'records and',counts.commands,'command replies.');
 }catch{
  console.error('Import failed. Keep the source offline and check database access, empty target, keys, and source integrity.');
  process.exitCode=1;
 }finally{await target?.close();}
}
