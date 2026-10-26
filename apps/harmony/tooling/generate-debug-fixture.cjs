#!/usr/bin/env node
// Local internal fixture only. No private key is serialized; no native runtime gate is asserted.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {baseline,canonical,digest}=require('./runtime-baseline.cjs');
const app=path.resolve(__dirname,'..'),root=path.resolve(app,'../..');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
function run(command,args,log,env={}){const fd=fs.openSync(log,'w');try{const result=spawnSync(command,args,{cwd:app,env:{...process.env,...env},stdio:['ignore',fd,fd]});if(result.error)throw result.error;if(result.status!==0)throw Error(`Command failed (${result.status}); see ${log}`);}finally{fs.closeSync(fd);}}
async function generate(out,options={}){
 const {createArtifactManifest,validateArtifactDirectory,assertHostCompatibility}=await import("@foundation/module-contracts");
 if(fs.existsSync(out))throw Error('Output already exists; use a new --out directory');fs.mkdirSync(out,{recursive:true});
 const configFile=path.join(app,'modules/host-config.json'),original=fs.readFileSync(configFile);
 if(JSON.parse(original).enabled!==false)throw Error('Default config must remain disabled');
 const raw=path.join(app,'harmony/entry/src/main/resources/rawfile'),backup=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-fixture-'));
 fs.cpSync(raw,path.join(backup,'raw'),{recursive:true});
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const publicDer=publicKey.export({format:'der',type:'spki'}).toString('base64'),keyId='harmony-internal-'+crypto.randomBytes(8).toString('hex');
 const config=JSON.parse(original);config.enabled=true;config.allowHttp=true;
 config.host.engineId='hermes-rnoh-'+JSON.parse(fs.readFileSync(path.join(app,'package.json'))).dependencies['@react-native-oh/react-native-harmony'];
 config.publicKeys={[keyId]:publicDer};config.trustedSessionOrigins=['http://127.0.0.1:9300'];config.trustedArtifactOrigins=['http://127.0.0.1:9100'];config.artifactBaseUrl='http://127.0.0.1:9100/harmony/demo_harmony/';
 const buildEnv={PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH};
 try{
  write(configFile,config);
  run('npm',['run','bundle'],path.join(out,'metro-main.log'),buildEnv);
  run('sh',['tooling/build-modules.sh'],path.join(out,'metro-seed.log'),buildEnv);
  const first=baseline({root,internalHost:true});
  write(path.join(out,'runtime-baseline.seed.json'),first);
  config.host.runtimeId=first.runtime.runtimeId;config.host.basePackageFingerprint=first.basePackageFingerprint;write(configFile,config);
  write(path.join(out,'host-config.internal.json'),config);
  run('sh',['tooling/build-modules.sh'],path.join(out,'metro-final.log'),buildEnv);
  const final=baseline({root,internalHost:true});
  write(path.join(out,'runtime-baseline.pre-native.json'),final);
  if(first.runtime.runtimeId!==final.runtime.runtimeId||first.basePackageFingerprint!==final.basePackageFingerprint)throw Error('Runtime/base fingerprint did not reach fixed point');
  const directory=path.join(out,'public/harmony/demo_harmony');fs.mkdirSync(directory,{recursive:true});
  for(const file of config.orderedPaths)fs.copyFileSync(path.join(raw,'modules',file),path.join(directory,file));
  if(options.moduleResources===true){
   const resources=path.join(directory,'resources');fs.mkdirSync(resources);
   fs.copyFileSync(path.join(app,'modules/assets/foundation-sample.png'),path.join(resources,'foundation-sample.png'));
   for(const name of ['StintUltraCondensed-Regular.ttf','StintUltraCondensed-OFL.txt'])fs.copyFileSync(path.join(raw,'fonts',name),path.join(resources,name));
  }
  const manifest=createArtifactManifest(directory,{moduleId:'demo_harmony',moduleVersion:'1.0.0',buildId:crypto.randomUUID().replaceAll('-',''),platform:'harmony',engineId:config.host.engineId,bundleFormat:'metro-js',runtimeId:config.host.runtimeId,runtimeScope:'build-inputs',basePackageFingerprint:config.host.basePackageFingerprint,sdkVersionRange:'^1.0.0',sdkCapabilities:[],routes:['/debug'],entry:'base.bundle.js',dependencies:{},osApiRange:{min:24}});
  assertHostCompatibility(manifest,config.host);validateArtifactDirectory(directory,manifest,config.host);
  const payload=Buffer.from(canonical(manifest)),signature=crypto.sign('sha256',payload,privateKey).toString('base64');
  if(!crypto.verify('sha256',payload,publicKey,Buffer.from(signature,'base64')))throw Error('Signature self-verification failed');
  const envelope={manifest,signature:{algorithm:'ecdsa-p256-sha256',keyId,value:signature}};
  write(path.join(out,'signed-artifact.json'),envelope);write(path.join(out,'public-key.json'),{keyId,algorithm:'ecdsa-p256-sha256',publicKey:publicDer});
  // Envelope lives outside signed file inventory; server routes it separately.
  write(path.join(out,'public/harmony/signed-artifact.json'),envelope);
  const sessionHost={schemaVersion:1,mode:'bundle',appId:config.appId,moduleId:manifest.moduleId,platform:'harmony',runtimeId:manifest.runtimeId,sdkVersionRange:'^1.0.0',entryRoute:'/debug',artifactManifestUrl:'http://127.0.0.1:9100/harmony/signed-artifact.json'};
  write(path.join(out,'session-host.json'),{template:sessionHost,host:config.host,artifactId:manifest.artifactId,sessionOrigin:config.trustedSessionOrigins[0],serverMustAssign:['sessionId','expiresAt'],deviceGate:false});
  run('sh',['build-unsigned.sh'],path.join(out,'internal-hap.log'),{FOUNDATION_INTERNAL_DEBUG:'1',FOUNDATION_BUILD_MODE:'debug'});
  const after=baseline({root,internalHost:true});if(after.runtime.runtimeId!==final.runtime.runtimeId||after.basePackageFingerprint!==final.basePackageFingerprint)throw Error('Native build changed fingerprint inputs; rerun with stabilized codegen');
  const hap=path.join(out,'internal-unsigned.hap');fs.copyFileSync(path.join(app,'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'),hap);
  run('python3',['verify-artifact.py'],path.join(out,'hap-validation.json'));
  run('python3',['tooling/verify-modules-hap.py'],path.join(out,'modules-validation.json'));
  // Extract the actual HAP config and each JS file, compare exact bytes, not just filenames.
  const py=`import zipfile,json,hashlib,sys\nz=zipfile.ZipFile(sys.argv[1]); c=open(sys.argv[2],'rb').read(); assert z.read('resources/rawfile/harmony-host-config.json')==c\nfor n in ['base','a','b']:\n assert z.read('resources/rawfile/modules/'+n+'.bundle.js')==open(sys.argv[3]+'/'+n+'.bundle.js','rb').read()\nprint('PASS HAP exact trusted config and signed module bytes')`;
  run('python3',['-c',py,hap,path.join(out,'host-config.internal.json'),directory],path.join(out,'hap-exact-validation.log'));
  run('python3',['tooling/verify-backup-policy.py',hap],path.join(out,'backup-exact-validation.log'));
  write(path.join(out,'runtime-baseline.json'),after);
  const report={schemaVersion:1,deviceGate:false,privateKeyPersisted:false,buildIntent:after.buildIntent,runtimeId:manifest.runtimeId,basePackageFingerprint:manifest.basePackageFingerprint,artifactId:manifest.artifactId,files:manifest.files,hap:{bytes:fs.statSync(hap).size,sha256:sha(fs.readFileSync(hap)),signed:false},trust:{...after.trust,exactConfigDigest:digest(config)},checks:['runtime fixed point','signature self-verification','manifest inventory and host compatibility','native build','HAP exact embedded trust and JS byte comparison','HAP compiled backup extension resource binding and disabled profile'],defaultConfigRestored:true};
  write(path.join(out,'report.json'),report);return report;
 } finally {fs.writeFileSync(configFile,original);fs.rmSync(raw,{recursive:true,force:true});fs.cpSync(path.join(backup,'raw'),raw,{recursive:true});fs.rmSync(backup,{recursive:true,force:true});}
}
module.exports={generate};
if(require.main===module){const i=process.argv.indexOf('--out');generate(path.resolve(i<0?path.join(app,'.debug-fixture'):process.argv[i+1]),{moduleResources:process.argv.includes('--module-resources')}).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});}
