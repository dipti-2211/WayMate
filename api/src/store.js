import {RetentionStore} from './retention.js';
import {codec} from './sealed.js';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
export class Store extends RetentionStore {
  constructor(path=':memory:',config={}) {
    super();
    this.codec=codec(config.DATA_KEY);
    this.retention=Number(config.RETENTION_DAYS||0);
    if(!Number.isSafeInteger(this.retention)||this.retention<0||this.retention>3650)throw Error('Invalid retention period.');
    if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,owner TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,id));
      CREATE INDEX IF NOT EXISTS record_owner ON records(kind,owner);
      CREATE TABLE IF NOT EXISTS commands(owner TEXT NOT NULL,key TEXT NOT NULL,body_hash TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(owner,key));`);
    // Fail startup before a missing or replaced key can create a mixed-key store.
    try {
      const record=this.db.prepare("SELECT * FROM records WHERE data GLOB 'wm1:*' LIMIT 1").get();
      if(record)this.decode(record.kind,record);
      const command=this.db.prepare("SELECT * FROM commands WHERE response GLOB 'wm1:*' LIMIT 1").get();
      if(command)this.response(command);
    } catch {
      this.db.close();
      throw Error('Cannot open protected storage.');
    }
  }
  decode(kind,r){return this.codec.decode(r.data,['record',kind,r.id,r.owner]);}
  get(kind,id){
    const r=this.db.prepare('SELECT id,owner,data FROM records WHERE kind=? AND id=?').get(kind,id);
    return r?this.decode(kind,r):null;
  }
  put(kind,data,owner=data.owner){
    if(!owner||owner!==data.owner)throw Error('Invalid record owner.');
    const result=this.db.prepare(`INSERT INTO records VALUES (?,?,?,?)
      ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data WHERE records.owner=excluded.owner`)
      .run(kind,data.id,owner,this.codec.encode(data,['record',kind,data.id,owner]));
    if(!result.changes)throw Error('Record owner mismatch.');
    return data;
  }
  list(kind,owner){
    const rows=owner===undefined?this.db.prepare('SELECT id,owner,data FROM records WHERE kind=?').all(kind)
      :this.db.prepare('SELECT id,owner,data FROM records WHERE kind=? AND owner=?').all(kind,owner);
    return rows.map(r=>this.decode(kind,r));
  }
  response(row){return this.codec.decode(row.response,['command',row.owner,row.key,row.body_hash]);}
  cacheCommand(owner,key,hash,value){
    this.db.prepare('INSERT INTO commands VALUES (?,?,?,?)').run(owner,key,hash,this.codec.encode(value,['command',owner,key,hash]));
  }
  remove(kind,id){this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind,id);}
  transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const value=fn();this.db.exec('COMMIT');return value;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  removeReplies(owner,ids,tripId){
    const remove=this.db.prepare('DELETE FROM commands WHERE owner=? AND key=?');
    for(const row of this.db.prepare('SELECT * FROM commands WHERE owner=?').all(owner)){
      const result=this.response(row);
      if(ids.has(result?.id)||(tripId&&result?.trip_id===tripId))remove.run(owner,row.key);
    }
  }
  due(kind){return this.list(kind);}
  ping(){this.db.prepare('SELECT 1 FROM records LIMIT 1').get();}
  commandRow(owner,key){return this.db.prepare('SELECT * FROM commands WHERE owner=? AND key=?').get(owner,key);}
  registrationCount(){return this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='registration'").get().n;}
  deleteOwner(owner){
    this.db.prepare('DELETE FROM commands WHERE owner=?').run(owner);
    this.db.prepare('DELETE FROM records WHERE owner=?').run(owner);
  }
  // Async command handlers share the single local development connection.
  queue=Promise.resolve();
  afterCommit(fn){this.queue.then(fn).catch(()=>{});}
  atomic(fn){
    const result=this.queue.then(async()=>{
      this.db.exec('BEGIN IMMEDIATE');
      try{const value=await fn();this.db.exec('COMMIT');return value;}
      catch(err){this.db.exec('ROLLBACK');throw err;}
    });
    this.queue=result.catch(()=>{});
    return result;
  }
  close(){this.db.close();}
}
