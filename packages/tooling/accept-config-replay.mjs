import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// Reversible internal-host fault: replace only the public sealed config file,
// leaving Keychain/Keystore enrollment and high-watermarks untouched.
const args=process.argv.slice(2);
const value=name=>args[args.indexOf(name)+1];
const platform=value('--platform'), oldFile=value('--old-cache'), output=value('--output');
if(!['android','ios'].includes(platform)||![oldFile,output].every(x=>/^artifacts\/[a-z0-9._/-]+$/.test(x??'')&&!x.includes('..')))throw Error('Required --platform, --old-cache artifacts/<file>, --output artifacts/<dir>');
const adb='/Users/lee/Library/Android/sdk/platform-tools/adb';
const simulator=process.env.FOUNDATION_IOS_SIMULATOR??'05D8F673-B180-4630-9618-635756962500';
const app='org.reactjs.native.example.Boilerplate';
function run(command,argv,input){
 const result=spawnSync(command,argv,{encoding:'utf8',input,timeout:20000,maxBuffer:1048576});
 if(result.status!==0)throw Error(`Device command failed: ${command} ${argv.slice(0,3).join(' ')}`);
 return result.stdout;
}
const container=platform==='ios'?run('xcrun',['simctl','get_app_container',simulator,app,'data']).trim():null;
const base=platform==='android'?'/data/user/0/com.boilerplate/files/foundation':path.join(container,'Library/Application Support/foundation');
async function read(relative){return platform==='android'?run(adb,['exec-out','cat',base+'/'+relative]):readFile(path.join(base,relative),'utf8');}
async function write(relative,text){
 if(platform==='android')run(adb,['shell',`cat > ${base}/${relative}`],text);
 else await writeFile(path.join(base,relative),text);
}
function stop(){platform==='android'?run(adb,['shell','am','force-stop','com.boilerplate']):run('xcrun',['simctl','terminate',simulator,app]);}
function launch(){platform==='android'?run(adb,['shell','am','start','-n','com.boilerplate/.MainActivity','--es','foundation.diagnostic','core']):run('xcrun',['simctl','launch',simulator,app,'-FoundationDiagnostic','core']);}
const reportPath='staging/config-diagnostic-report.json';
const before=JSON.parse(await read(reportPath));
if(before.snapshot?.status!=='cached'||before.snapshot.aEnabled!==false||before.snapshot.bEnabled!==true||before.snapshot.recoveryEnabled!==true||!/^[a-f0-9]{64}$/.test(before.scopeKey))throw Error('Offline cached disabled-A / usable-B config required');
const file=`pointers/configs/${before.scopeKey}.json`;
stop();
const original=await read(file),old=await readFile(oldFile,'utf8');
const currentBody=JSON.parse(JSON.parse(original).body),oldBody=JSON.parse(JSON.parse(old).body);
if(currentBody.scopeKey!==oldBody.scopeKey||currentBody.version<=oldBody.version||currentBody.maxRevision<=oldBody.maxRevision||oldBody.kills.length!==0)throw Error('Actual older authentic pre-kill cache required');
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'original-cache.json'),original);
let result;
try {
 await write(file,old);
 const startedAt=Date.now();launch();
 const deadline=startedAt+20000;
 while(Date.now()<deadline){
  result=JSON.parse(await read(reportPath));
  if(result.observedAt>=startedAt&&result.completed)break;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 if(result.observedAt<startedAt||!result.completed||result.cacheInitial!=='storage-error'||result.snapshot?.status!=='storage-error'||result.snapshot.aEnabled!==false||result.snapshot.bEnabled!==false||result.snapshot.recoveryEnabled!==true)throw Error('Old authentic file was not rejected with protected recovery');
 await writeFile(path.join(output,'rejected-report.json'),JSON.stringify(result,null,2)+'\n');
 await writeFile(path.join(output,'report.json'),JSON.stringify({platform,passed:true,producerOnly:true,scopeKey:before.scopeKey,currentVersion:currentBody.version,currentRevision:currentBody.maxRevision,replayedVersion:oldBody.version,replayedRevision:oldBody.maxRevision,secureStoreUntouched:true},null,2)+'\n');
 console.log(JSON.stringify({platform,passed:true,oldRevision:oldBody.maxRevision,currentRevision:currentBody.maxRevision,output}));
}finally{
 stop();await write(file,original);launch();
}
