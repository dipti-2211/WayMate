import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

export function keyBytes(encoded){
 if(!encoded||!/^[A-Za-z0-9+/]{43}=$/.test(encoded))throw Error('A 32-byte base64 key is required.');
 const key=Buffer.from(encoded,'base64');
 if(key.length!==32||key.toString('base64')!==encoded)throw Error('Invalid key format.');
 return key;
}
export function codec(encoded){
 const key=encoded?keyBytes(encoded):null;
 return {
  encode(value,context){
   const data=JSON.stringify(value);
   if(!key)return data;
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
   cipher.setAAD(Buffer.from(JSON.stringify(context)));
   const ciphertext=Buffer.concat([cipher.update(data,'utf8'),cipher.final()]);
   return 'wm1:'+Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64');
  },
  decode(data,context){
   // Existing installations can read their prior JSON without a bulk migration.
   if(!data.startsWith('wm1:'))return JSON.parse(data);
   if(!key)throw Error('Encrypted storage requires the original key.');
   const bytes=Buffer.from(data.slice(4),'base64');
   const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
   decipher.setAAD(Buffer.from(JSON.stringify(context)));
   decipher.setAuthTag(bytes.subarray(12,28));
   return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
  }
 };
}
