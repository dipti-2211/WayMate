import {DatabaseSync} from 'node:sqlite';
import {linkSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {codec,keyBytes} from './sealed.js';
import {Store} from './store.js';

// Offline maintenance only. Never edit the source or publish partial output.
// Build a new database from logical rows to avoid copying old plaintext pages.
export function protectedCopy(source,destination,oldKey,newKey){
 keyBytes(newKey);
 const reader=codec(oldKey);
 const dir=mkdtempSync(join(dirname(destination),'.waymate-rekey-'));
 const path=join(dir,'candidate.sqlite');
 let input,output;
 try{
  input=new DatabaseSync(source,{readOnly:true});
  input.exec('BEGIN');
  if(input.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Damaged source.');
  const names=input.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  if(names.map(x=>x.name).join(',')!=='commands,records')throw Error('Unexpected tables.');
  for(const [name,columns] of [['commands','owner,key,body_hash,response'],['records','kind,id,owner,data']]){
   if(input.prepare('PRAGMA table_info('+name+')').all().map(r=>r.name).join(',')!==columns)throw Error('Unexpected columns.');
  }
  output=new Store(path,{DATA_KEY:newKey});
  let records=0,commands=0;
  output.transaction(()=>{
   for(const row of input.prepare('SELECT * FROM records').iterate()){
    const value=reader.decode(row.data,['record',row.kind,row.id,row.owner]);
    if(value.id!==row.id||value.owner!==row.owner)throw Error('Inconsistent ownership.');
    output.put(row.kind,value);
    if(!isDeepStrictEqual(value,output.get(row.kind,row.id)))throw Error('Record verification failed.');
    records++;
   }
   const get=output.db.prepare('SELECT * FROM commands WHERE owner=? AND key=?');
   for(const row of input.prepare('SELECT * FROM commands').iterate()){
    const reply=reader.decode(row.response,['command',row.owner,row.key,row.body_hash]);
    output.cacheCommand(row.owner,row.key,row.body_hash,reply);
    if(!isDeepStrictEqual(reply,output.response(get.get(row.owner,row.key))))throw Error('Response verification failed.');
    commands++;
   }
  });
  output.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  if(output.db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Damaged copy.');
  output.close();output=null;
  linkSync(path,destination);
  return {records,commands};
 }finally{
  output?.close();input?.close();rmSync(dir,{recursive:true,force:true});
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 process.umask(0o077);
 try{
  const result=protectedCopy(process.argv[2],process.argv[3],process.env.SOURCE_DATA_KEY,process.env.DATA_KEY);
  console.log('Verified encrypted copy',result);
 }catch{
  console.error('Copy blocked. Verify source format, keys and unused destination.');process.exitCode=1;
 }
}
