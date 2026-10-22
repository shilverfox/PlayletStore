#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {canonical,digest}=require('./runtime-baseline.cjs');
async function verify(directory){
 const {validateArtifactDirectory,assertHostCompatibility}=await import('../../../packages/module-contracts/artifact-manifest.mjs');
 const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n)));
 const config=read('host-config.internal.json'),envelope=read('signed-artifact.json'),report=read('report.json'),evidence=read('runtime-baseline.json'),session=read('session-host.json');
 if(!config.enabled||!config.allowHttp||report.deviceGate!==false||evidence.deviceGate!==false||report.privateKeyPersisted!==false)throw Error('Invalid internal fixture gate');
 if(config.host.runtimeId!==report.runtimeId||report.runtimeId!==evidence.runtime.runtimeId||config.host.basePackageFingerprint!==report.basePackageFingerprint||report.basePackageFingerprint!==evidence.basePackageFingerprint)throw Error('Fingerprint identity mismatch');
 const {runtimeId,...descriptor}=evidence.runtime;
 if(runtimeId!=='harmony:sha256:'+digest(descriptor))throw Error('Runtime descriptor tampered');
 if(digest(config)!==report.trust.exactConfigDigest)throw Error('Trust configuration changed');
 const signature=envelope.signature,key=config.publicKeys[signature.keyId];
 if(signature.algorithm!=='ecdsa-p256-sha256'||!key||!crypto.verify('sha256',Buffer.from(canonical(envelope.manifest)),crypto.createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'}),Buffer.from(signature.value,'base64')))throw Error('Signature rejected');
 if(envelope.manifest.artifactId!==report.artifactId||session.artifactId!==report.artifactId||session.template.runtimeId!==report.runtimeId)throw Error('Artifact/session identity mismatch');
 assertHostCompatibility(envelope.manifest,config.host);
 validateArtifactDirectory(path.join(directory,'public/harmony/demo_harmony'),envelope.manifest,config.host);
 if(canonical(envelope)!==canonical(read('public/harmony/signed-artifact.json')))throw Error('Served envelope mismatch');
 const hap=fs.readFileSync(path.join(directory,'internal-unsigned.hap'));
 if(hap.length!==report.hap.bytes||crypto.createHash('sha256').update(hap).digest('hex')!==report.hap.sha256)throw Error('HAP digest mismatch');
 return {verified:true,deviceGate:false,artifactId:report.artifactId};
}
module.exports={verify};
if(require.main===module)verify(path.resolve(process.argv[2])).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1});
