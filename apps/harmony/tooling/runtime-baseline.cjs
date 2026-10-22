#!/usr/bin/env node
// Build-input evidence only; never a native/device compatibility gate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
function normalizeTrust(config){const result=JSON.parse(JSON.stringify(config));if(result.host){delete result.host.runtimeId;delete result.host.basePackageFingerprint;}delete result.artifactBaseUrl;return result;}
function records(root,inputs){const out=[];const visit=(file)=>{const stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw Error('Unexpected source symlink: '+file);if(stat.isDirectory()){for(const child of fs.readdirSync(file).sort()){if(['node_modules','oh_modules','build','.cxx','.hvigor','rawfile','.git'].includes(child))continue;visit(path.join(file,child));}}else if(stat.isFile()){const relative=path.relative(root,file).split(path.sep).join('/');let bytes=fs.readFileSync(file);if(relative.endsWith('/foundation/InternalBuild.ets')){if(!/^export const FOUNDATION_INTERNAL_HOST: boolean = (true|false);\s*$/.test(bytes.toString()))throw Error('Unexpected generated internal flag source');bytes=Buffer.from('FOUNDATION_INTERNAL_HOST: bound by explicit buildIntent');}out.push({path:relative,sha256:sha(bytes)});}};for(const input of inputs)visit(path.resolve(root,input));return out.sort((a,b)=>a.path.localeCompare(b.path));}
function digest(list){return sha(canonical(list));}
// Bind every first-party SDK contract, including capabilities not imported by the
// current demo base. Adding a new foundation package must change host identity.
function sdkSourceInputs(root){return fs.readdirSync(path.join(root,'packages'),{withFileTypes:true}).filter(entry=>entry.name.startsWith('foundation-')&&fs.existsSync(path.join(root,'packages',entry.name,'src'))).map(entry=>'packages/'+entry.name+'/src').sort();}
function sdkSourceRecords(root){return records(root,sdkSourceInputs(root));}
function baseline({root=path.resolve(__dirname,'../../..'),sdk=process.env.DEVECO_SDK_HOME||'/Applications/DevEco-Studio.app/Contents/sdk',configPath,buildMode='debug',internalHost=false}={}){
 if(!['debug','release'].includes(buildMode)||typeof internalHost!=='boolean'||(buildMode==='release'&&internalHost))throw Error('Invalid native build intent');
 const buildIntent={buildMode,internalHost};
 const app=path.join(root,'apps/harmony');
 const config=JSON.parse(fs.readFileSync(configPath||path.join(app,'modules/host-config.json'),'utf8'));
 const releasePolicy=JSON.parse(fs.readFileSync(path.join(app,'release/release-host-config.json'),'utf8'));
 const releaseTrust={normalizedDigest:digest(normalizeTrust(releasePolicy)),exactConfigDigest:digest(releasePolicy)};
 const controlPolicy=JSON.parse(fs.readFileSync(path.join(app,'release/release-control-config.json'),'utf8'));
 const controlTrust={exactConfigDigest:digest(controlPolicy)};
 const har=path.join(app,'node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har');
 const harHash=sha(fs.readFileSync(har));
 const installed=path.join(app,'harmony/oh_modules/.ohpm');
 const rnohDir=fs.readdirSync(installed).find(n=>n.startsWith('@rnoh+react-native-openharmony@'));
 if(!rnohDir)throw Error('Installed RNOH HAR missing');
 const rnoh=path.join(installed,rnohDir,'oh_modules/@rnoh/react-native-openharmony');
 const cmake=fs.readFileSync(path.join(rnoh,'src/main/cpp/RNOH/CMakeLists.txt'),'utf8');
 if(!cmake.includes('JSEngine/hermes')||!cmake.includes('USE_HERMES=1'))throw Error('Hermes engine source evidence missing');
 const cache=path.join(app,'harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja');
 const cacheText=fs.readFileSync(cache,'utf8');
 const selection=cacheText.includes('-DUSE_HERMES=1')?'1':undefined;
 if(!['ON','TRUE','1'].includes(selection))throw Error('Current debug native build does not prove Hermes selection');
 const sdkFiles=['default/sdk-pkg.json','default/openharmony/native/oh-uni-package.json','default/openharmony/ets/oh-uni-package.json','default/openharmony/toolchains/oh-uni-package.json'];
 for(const api of ['@ohos.file.fs.d.ts','@ohos.net.http.d.ts','@ohos.security.huks.d.ts','@ohos.security.cryptoFramework.d.ts','@ohos.multimedia.image.d.ts','@ohos.multimedia.camera.d.ts','@ohos.systemDateTime.d.ts','@ohos.window.d.ts'])sdkFiles.push('default/openharmony/ets/api/'+api);
 const sdkRecords=sdkFiles.map(name=>({path:name,sha256:sha(fs.readFileSync(path.join(sdk,name)))}));
 const sdkMetadata=JSON.parse(fs.readFileSync(path.join(sdk,'default/sdk-pkg.json'),'utf8')).data;
 const packageJson=JSON.parse(fs.readFileSync(path.join(app,'package.json'),'utf8'));
 const engineId='hermes-rnoh-'+packageJson.dependencies['@react-native-oh/react-native-harmony'];
 const graph=JSON.parse(fs.readFileSync(path.join(app,'.module-build/base.json'),'utf8'));
 const baseSources=[];
 for(const item of Object.keys(graph).sort()){
  if(item==='modules/host-config.json')continue;
  if(item==='__prelude__'){baseSources.push({path:'virtual:metro-prelude',sha256:sha('serializer/config/lock-bound')});continue;}
  const source=item.startsWith('require-')?item.slice(8):path.resolve(app,item);
  if(!fs.existsSync(source))throw Error('Serialized base graph source missing: '+item);
  baseSources.push({path:(item.startsWith('require-')?'virtual:require:':'')+path.relative(app,source).split(path.sep).join('/'),sha256:sha(fs.readFileSync(source))});
 }
 const releaseGraph=JSON.parse(fs.readFileSync(path.join(app,'.release-build/base.graph.json'),'utf8'));
 const releaseBaseSources=[];
 for(const item of Object.keys(releaseGraph).sort()){
  if(['release/release-host-config.json','modules/host-config.json'].includes(item))continue;
  if(item==='__prelude__'){releaseBaseSources.push({path:'virtual:metro-prelude',sha256:sha('release-serializer/config/lock-bound')});continue;}
  const source=item.startsWith('require-')?item.slice(8):path.resolve(app,item);
  if(!fs.existsSync(source))throw Error('Serialized release base graph source missing: '+item);
  releaseBaseSources.push({path:(item.startsWith('require-')?'virtual:require:':'')+path.relative(app,source).split(path.sep).join('/'),sha256:sha(fs.readFileSync(source))});
 }
 const inputs={
  rn:records(root,['apps/harmony/package.json','apps/harmony/package-lock.json','apps/harmony/node_modules/react-native/package.json','apps/harmony/node_modules/@react-native-oh/react-native-harmony/package.json']),
  nativeDependencies:records(root,['apps/harmony/native-deps','apps/harmony/harmony/entry/oh-package.json5','apps/harmony/harmony/entry/src/main/ets','apps/harmony/harmony/entry/src/main/cpp','apps/harmony/harmony/entry/src/main/module.json5','apps/harmony/harmony/entry/src/main/resources/base/profile','apps/harmony/harmony/oh-package.json5','apps/harmony/harmony/oh-package-lock.json5']),
  codegen:records(root,['apps/harmony/harmony/entry/src/main/cpp/generated','apps/harmony/harmony/entry/src/main/cpp/autolinking.cmake','apps/harmony/harmony/entry/src/main/ets/RNOHPackagesFactory.ets','apps/harmony/harmony/entry/src/main/ets/PackageProvider.ets']),
  sharedDependencies:records(root,['apps/harmony/index.js','apps/harmony/NativeDiagnostics.js','apps/harmony/BootHost.js','apps/harmony/HostServices.js','apps/harmony/modules/base.js','packages/foundation-ui/assets/StintUltraCondensed-Regular.ttf','packages/foundation-ui/assets/OFL.txt','packages/foundation-ui/assets/foundation-sample.png','apps/harmony/release/base.js','apps/harmony/release/module-a.js','apps/harmony/release/module-b.js','apps/harmony/modules/DebugControllerHost.js','apps/harmony/harmony/entry/src/main/js','packages/module-contracts/artifact-manifest.mjs','packages/module-contracts/artifact-manifest.d.mts',...sdkSourceInputs(root)]),
  configuration:records(root,['apps/harmony/metro.config.js','apps/harmony/metro.modules.config.js','apps/harmony/metro.release.config.js','apps/harmony/release/metro-layout.json','apps/harmony/release/release-control-config.json','apps/harmony/tooling/build-release-modules.cjs','apps/harmony/babel.config.js','apps/harmony/tooling/build-modules.sh','apps/harmony/build-unsigned.sh','apps/harmony/harmony/build-profile.json5','apps/harmony/harmony/entry/build-profile.json5'])
 };
 const components={rn:digest(inputs.rn),engine:digest([{harSha256:harHash,engineId,selection}]),nativeDependencies:digest({files:inputs.nativeDependencies,sdk:sdkRecords}),codegen:digest(inputs.codegen),sharedDependencies:digest({files:inputs.sharedDependencies,baseSources,releaseBaseSources,lock:digest(inputs.rn)}),configuration:digest({buildIntent,files:inputs.configuration,trust:normalizeTrust(config),releaseTrust:releaseTrust.normalizedDigest,controlTrust:controlTrust.exactConfigDigest,algorithmSourceSha256:sha(fs.readFileSync(__filename))})};
 const descriptor={scope:'build-inputs',platform:'harmony',engineId,bundleFormat:'metro-js',components};
 const basePackageFingerprint=digest({schemaVersion:1,rn:components.rn,engine:components.engine,nativeDependencies:components.nativeDependencies,codegen:components.codegen,sharedDependencies:components.sharedDependencies,bundlerConfiguration:digest(inputs.configuration)});
 return {schemaVersion:1,deviceGate:false,buildIntent,releaseTrust,controlTrust,runtime:{...descriptor,runtimeId:'harmony:sha256:'+digest(descriptor)},basePackageFingerprint,trust:{normalizedDigest:digest(normalizeTrust(config)),exactConfigDigest:digest(config),configFileSha256:sha(fs.readFileSync(configPath||path.join(app,'modules/host-config.json'))),excluded:['host.runtimeId','host.basePackageFingerprint','artifactBaseUrl'],bindingRule:'After final IDs/URL are written, freeze exactConfigDigest with HAP hash + signed artifact envelope in trusted release attestation; compare embedded raw config exact digest before distribution.'},evidence:{har:{path:'apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har',sha256:harHash},engineSelection:{source:'RNOH/CMakeLists.txt',compiledCache:'entry/.cxx/default/default/debug/arm64-v8a/build.ninja',USE_HERMES:selection},sdkMetadata,sdkRecords,inputs,baseSources,releaseBaseSources},excludedGenerated:['entry/src/main/resources/rawfile/**','harmony/**/build/**','harmony/**/.cxx/** (selection checked but machine-specific cache not hashed)','modules/host-config.json raw bytes (normalized projection hashed; exact digest reported separately)']};
}
module.exports={baseline,normalizeTrust,canonical,digest,sdkSourceRecords};
if(require.main===module){const configIndex=process.argv.indexOf('--config');console.log(JSON.stringify(baseline({configPath:configIndex<0?undefined:path.resolve(process.argv[configIndex+1]),buildMode:process.argv.includes('--release')?'release':'debug',internalHost:process.argv.includes('--internal-host')}),null,2));}
