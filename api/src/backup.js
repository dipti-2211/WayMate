import {backup,DatabaseSync} from 'node:sqlite';
import {createReadStream,createWriteStream,mkdtempSync,rmSync,appendFileSync,writeFileSync,
  readSync,openSync,closeSync,statSync,linkSync,readdirSync,unlinkSync} from 'node:fs';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pipeline} from 'node:stream/promises';
import {pathToFileURL} from 'node:url';
import {keyBytes} from './sealed.js';

function check(db){
 if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Invalid SQLite snapshot');
 for(const table of ['records','commands'])db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get();
}
export async function snapshot(source,dest,key){
 const scratch=mkdtempSync(join(tmpdir(),'waymate-')),out=mkdtempSync(join(dirname(dest),'.backup-'));
 const raw=join(scratch,'db'),sealed=join(out,'sealed');
 try{
  const db=new DatabaseSync(source,{readOnly:true});
  try{check(db);await backup(db,raw);}finally{db.close();}
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyBytes(key),nonce);
  writeFileSync(sealed,nonce,{mode:0o600,flag:'wx'});
  await pipeline(createReadStream(raw),cipher,createWriteStream(sealed,{flags:'a'}));
  appendFileSync(sealed,cipher.getAuthTag());
  linkSync(sealed,dest);
 }finally{rmSync(scratch,{recursive:true,force:true});rmSync(out,{recursive:true,force:true});}
}
export async function restore(source,dest,key){
 const dir=mkdtempSync(join(dirname(dest),'.restore-')),temp=join(dir,'candidate.sqlite');
 try{
  const size=statSync(source).size,iv=Buffer.alloc(12),tag=Buffer.alloc(16);
  if(size<29)throw Error('Incomplete backup');
  const fd=openSync(source,'r');
  try{readSync(fd,iv,0,12,0);readSync(fd,tag,0,16,size-16);}finally{closeSync(fd);}
  const cipher=createDecipheriv('aes-256-gcm',keyBytes(key),iv);
  cipher.setAuthTag(tag);
  await pipeline(createReadStream(source,{start:12,end:size-17}),cipher,createWriteStream(temp,{flags:'wx',mode:0o600}));
  const db=new DatabaseSync(temp,{readOnly:true});
  try{check(db);}finally{db.close();}
  linkSync(temp,dest); // Atomic, refuses to overwrite an existing database.
 }finally{rmSync(dir,{recursive:true,force:true});}
}
// Only snapshots created with explicit expiry are eligible. Keep two generations
// even if the scheduler was offline for longer than the configured window.
export async function scheduledSnapshot(source,dir,key,days,at=Date.now()){
 if(!Number.isInteger(days)||days<0||days>3650)throw Error('Invalid backup retention.');
 const dest=join(dir,'waymate-'+at+(days?'-until-'+(at+days*86400000):'')+'.enc');
 await snapshot(source,dest,key);
 if(!days)return;
 const stamped=[];
 for(const file of readdirSync(dir,{withFileTypes:true})){
  const parts=/^waymate-(\d{13})-until-(\d{13})\.enc$/.exec(file.name);
  if(!file.isFile()||!parts)continue;
  const made=Number(parts[1]),until=Number(parts[2]);
  if(made<=at&&until>=made+86400000)stamped.push({made,until,name:file.name});
 }
 for(const item of stamped.sort((a,b)=>b.made-a.made).slice(2)){
  if(item.until<=at)unlinkSync(join(dir,item.name));
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 process.umask(0o077);
 const [action,from,to]=process.argv.slice(2);
 try{
  const key=process.env.BACKUP_KEY;
  if(!key||key===process.env.DATA_KEY)throw Error();
  if(action==='restore')await restore(from,to,key);
  else if(action==='backup')await snapshot(from,to,key);
  else if(action==='schedule'){
   const hours=Number(process.env.BACKUP_INTERVAL_HOURS||6);
   if(!Number.isInteger(hours)||hours<1||hours>24)throw Error();
   for(;;){
    await scheduledSnapshot('/data/waymate.sqlite','/backups',key,Number(process.env.BACKUP_RETENTION_DAYS||0));
    console.log('backup_complete');
    await new Promise(done=>setTimeout(done,hours*3600000));
   }
  }else throw Error();
 }catch{console.error('backup_or_restore_failed');process.exitCode=1;}
}
