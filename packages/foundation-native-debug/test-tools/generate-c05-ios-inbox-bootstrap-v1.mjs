import { createHash, createCipheriv, createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const str=s=>{const b=Buffer.from(s,'ascii');return Buffer.concat([u32(b.length),b]);};
const aes=Buffer.from(Array.from({length:32},(_,i)=>i)),auth=Buffer.from(Array.from({length:32},(_,i)=>160+i));
const vectors=[];
for(const [i,app] of ['com.foundation.synthetic.s2','a','A'+'.a'.repeat(126)+'.z'].entries()){
 const installation=`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,platform='ios';
 const descriptor=Buffer.from(JSON.stringify({appId:app,formatVersion:1,inboxInstallation:installation,keyPolicyVersion:1,platform,purpose:'native-deep-link-inbox-bootstrap-v1'}));
 const empty=Buffer.from(JSON.stringify({appId:app,episodes:[],formatVersion:1,inboxInstallation:installation,nextIngressSeq:1,platform,purpose:'native-deep-link-ingress-v1',records:[],timeFloor:0,version:1}));
 const header=Buffer.concat([Buffer.from('FDIB'),Buffer.from([1,1]),u32(empty.length+28)]),nonce=Buffer.from(Array.from({length:12},(_,j)=>i*16+j));
 const aad=Buffer.concat([Buffer.from('foundation-deeplink-inbox-aead-v1\0'),header,...[app,installation,platform,'native-deep-link-inbox-active-v1'].map(str)]);
 const c=createCipheriv('aes-256-gcm',aes,nonce);c.setAAD(aad);const frame=Buffer.concat([header,nonce,c.update(empty),c.final(),c.getAuthTag()]);
 const body=Buffer.concat([Buffer.from('FDII'),Buffer.from([1]),u32(descriptor.length),descriptor,u32(frame.length),frame]);
 const possession=Buffer.concat([Buffer.from('foundation-deeplink-inbox-bootstrap-possession-v1\0'),body]);const tag=createHmac('sha256',auth).update(possession).digest(),binding=Buffer.concat([body,tag]);
 vectors.push({app,installation,platform,descriptor:descriptor.toString(),descriptorHash:hash(descriptor),empty:empty.toString(),frame:frame.toString('base64'),frameHash:hash(frame),binding:binding.toString('base64'),bindingHash:hash(binding),tag:tag.toString('hex'),possession:possession.toString('base64')});
}
const out={formatVersion:1,note:'Public synthetic keys and fixed NONCES: reference/open only. No Keychain provenance or bootstrap authority.',aesKey:aes.toString('hex'),authKey:auth.toString('hex'),vectors};
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(out,null,2)+'\n');else process.stdout.write(JSON.stringify(out,null,2)+'\n');
