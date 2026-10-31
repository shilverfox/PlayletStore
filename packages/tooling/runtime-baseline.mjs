import {readFileSync,existsSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readHostAcceptance} from './host-acceptance.mjs';
import {readHostModuleDeclarations} from './host-module-declarations.mjs';
import {createRuntimeFingerprint,sha256,canonicalJson} from "@foundation/module-contracts";
import {captureFederationBuildInputs} from './federation-build-inputs.mjs';
import {productionRuntime,validateNativeBuildSettings} from './runtime-production-inputs.mjs';
const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
function sourceInventory(directory,root) {
 if(!existsSync(directory)) throw new Error(`Missing generated/source inputs: ${directory}`);
 const files={};
 function walk(dir) {
  for(const item of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
   const file=path.join(dir,item.name);
   if(item.isSymbolicLink()) throw new Error(`Source input symlink not allowed: ${file}`);
   if(item.isDirectory()) walk(file);
   else if(item.isFile() && (/\.(h|hpp|inc|c|cc|cxx|cpp|mm|m|java|js|tsx?|kt|swift|xml|json|plist|xcprivacy|gradle|podspec|rb|sh|xcscheme|modulemap|pro|cjs|mjs|mts|cts|json5)$/.test(item.name) || item.name==='CMakeLists.txt')) {
    const bytes=readFileSync(file,'utf8').replaceAll(root,'<WORKSPACE>');
    files[path.relative(root,file).split(path.sep).join('/')]=sha256(bytes);
   }
  }
 }
 walk(directory);
 if(!Object.keys(files).length) throw new Error(`No code/source inputs: ${directory}`);
 return files;
}
// Conservative authored source/configuration binding across variants. This is
// build-input evidence for the existing module-acceptance host, not exact native
// ABI or a Production/device compatibility claim. Historical envelopes stay immutable.
export function describeRuntime(platform,root=defaultRoot,{profile='module-acceptance',buildSettings}={}) {
 if(profile==='production')return productionRuntime(describeRuntime(platform,root),platform,root,{buildSettings});
 if(profile!=='module-acceptance') throw new Error('Unsupported runtime baseline profile');
 if(!['android','ios'].includes(platform)) throw new Error('No verified runtime baseline for this platform');
 readHostModuleDeclarations(root);
 readHostAcceptance(root);
 const app=path.join(root,'apps/mobile');
 const federationBuild=captureFederationBuildInputs(root);
 const pkg=JSON.parse(readFileSync(path.join(app,'package.json'),'utf8'));
 const dependencies=Object.fromEntries(Object.keys(pkg.dependencies).sort().map(name=>{
  const installed=JSON.parse(readFileSync(path.join(app,'node_modules',name,'package.json'),'utf8'));
  return [name,installed.version];
 }));
 const hermes=readFileSync(path.join(app,'node_modules/react-native/sdks/hermes-engine/version.properties'),'utf8').trim();
 const engineId=`hermes-config:${hermes.split('\n').map(line=>line.split('=')[1]).join('+')}`;
 const common=['index.production.js','rspack.production.mjs','yarn.lock','rspack.config.mjs','runtime/module-fallback.js','babel.config.js','host-modules.json','module-host-acceptance.json','index.module-acceptance.js','src/foundation/host-acceptance.ts','src/foundation/ModuleAcceptanceRoot.tsx','src/foundation/BootHost.tsx','src/foundation/ReleaseHost.tsx','src/foundation/host-control-services.ts','src/foundation/host-configuration.ts','src/foundation/HostContext.tsx'];
 const native=platform==='android'
  ? ['android/gradle.properties','android/build.gradle','android/app/build.gradle','android/settings.gradle','android/gradle/wrapper/gradle-wrapper.properties','android/app/src/main/AndroidManifest.xml']
  : ['ios/Podfile','ios/Podfile.lock','ios/Boilerplate.xcodeproj/project.pbxproj','ios/Boilerplate/Info.plist','ios/Boilerplate/Info.Production.plist','ios/PrivacyInfo.xcprivacy'];
 const inputs=Object.fromEntries([...common,...native].map(file=>{
  const candidate=path.join(app,file);
  if(!existsSync(candidate)) throw new Error(`Missing baseline input: ${file}`);
  return [file,sha256(file==='module-host-acceptance.json'?readFileSync(candidate):readFileSync(candidate,'utf8').replaceAll(root,'<WORKSPACE>'))];
 }));
 if(buildSettings?.qualificationInputsHash!==undefined) {
  const selection=validateNativeBuildSettings(buildSettings);
  if(platform!=='ios') throw Error('Qualification inputs require iOS');
  inputs['private-ios-qualification-build-settings']=sha256(canonicalJson(selection));
 }
 inputs['packages/foundation-module-runtime/src/host-declarations.ts']=sha256(readFileSync(path.join(root,'packages/foundation-module-runtime/src/host-declarations.ts')));
 inputs['tooling/host-module-declarations.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/host-module-declarations.mjs')));
 for(const file of ['packages/tooling/host-acceptance.mjs','packages/tooling/compile-host-acceptance.mjs','packages/tooling/federation-shared.mjs','packages/foundation-module-runtime/src/host-acceptance.ts','packages/foundation-config/src/schema.ts'])inputs[file]=sha256(readFileSync(path.join(root,file)));
 inputs['tooling/module-definitions.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/module-definitions.mjs')));
 inputs['tooling/runtime-baseline.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/runtime-baseline.mjs')));
 inputs['tooling/federation-build-inputs.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/federation-build-inputs.mjs')));
 inputs['installed/@foundation/federation-build']=sha256(canonicalJson(federationBuild));
 const generated=sourceInventory(path.join(app,platform==='android'?'android/app/build/generated/autolinking':'ios/build/generated/ios'),root);
 if(platform==='android') {
  for(const name of Object.keys(dependencies)) {
   const dir=path.join(app,'node_modules',name,'android/build/generated/source/codegen');
   if(existsSync(dir)) Object.assign(generated,sourceInventory(dir,root));
  }
 }
 const sdk=sourceInventory(path.join(root,'packages/foundation-sdk/src'),root);
 const core=sourceInventory(path.join(root,'packages/foundation-core/src'),root);
 const nativeSources=sourceInventory(path.join(app,platform==='android'?'android/app/src':'ios/Boilerplate'),root);
 if(platform==='ios') Object.assign(nativeSources,sourceInventory(path.join(app,'ios/scripts'),root));
 // Native implementations moved out of the host must remain compatibility inputs.
 for(const entry of readdirSync(path.join(root,'packages'),{withFileTypes:true})) {
  if(!entry.isDirectory() || !entry.name.startsWith('foundation-')) continue;
  const pkg=path.join(root,'packages',entry.name);
  for(const relative of platform==='android'?['android/src']:['ios']) {
   const dir=path.join(pkg,relative);
   if(existsSync(dir)) Object.assign(nativeSources,sourceInventory(dir,root));
  }
  for(const name of readdirSync(pkg).filter(name=>platform==='ios'&&name.endsWith('.podspec'))) {
   const file=path.join(pkg,name); nativeSources[path.relative(root,file).split(path.sep).join('/')]=sha256(readFileSync(file,'utf8').replaceAll(root,'<WORKSPACE>'));
  }
  const metadata=platform==='android'?['android/build.gradle','android/consumer-rules.pro']:[];
  if(existsSync(path.join(pkg,platform==='android'?'android/src':'ios'))) metadata.push('package.json','react-native.config.cjs');
  for(const name of metadata) if(existsSync(path.join(pkg,name))) {
   const file=path.join(pkg,name); nativeSources[path.relative(root,file).split(path.sep).join('/')]=sha256(readFileSync(file,'utf8').replaceAll(root,'<WORKSPACE>'));
  }
 }
 const sdkPackages={};
 for(const entry of readdirSync(path.join(root,'packages'),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
  const src=path.join(root,'packages',entry.name,'src');
  if(entry.isDirectory() && entry.name.startsWith('foundation-') && existsSync(src)) sdkPackages[entry.name]=sourceInventory(src,root);
 }
 // Bare versioned SDK imports resolve to compiled package entries. Bind the
 // actual local outputs and package metadata as well as their authored source.
 // An absent build tree changes the inventory and cannot reuse an old identity.
 const sdkCompiled={};
 // Node contract tooling is published without dist; bind its exact runtime and types.
 sdkCompiled['module-contracts']=sourceInventory(path.join(root,'packages/module-contracts'),root);
 for(const entry of readdirSync(path.join(root,'packages'),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
  const pkgRoot=path.join(root,'packages',entry.name),dist=path.join(pkgRoot,'dist'),metadata=path.join(pkgRoot,'package.json');
  if(!entry.isDirectory() || !entry.name.startsWith('foundation-') || !existsSync(dist) || !existsSync(metadata)) continue;
  sdkCompiled[entry.name]={...sourceInventory(dist,root),[path.relative(root,metadata).split(path.sep).join('/')]:sha256(readFileSync(metadata))};
 }
 const hostImplementation=sourceInventory(path.join(app,'src/foundation'),root);
 const sharedInputs={hostImplementation,react:dependencies.react,reactNative:dependencies['react-native'],sdk,core,sdkPackages,sdkCompiled,federationSharedPolicy:inputs['packages/tooling/federation-shared.mjs'],federationRuntimePlugin:inputs['runtime/module-fallback.js'],federationBuild};
 const components={rn:sha256(dependencies['react-native']),engine:sha256(hermes),nativeDependencies:sha256(canonicalJson({dependencies,nativeSources})),codegen:sha256(canonicalJson(generated)),sharedDependencies:sha256(canonicalJson(sharedInputs)),configuration:sha256(canonicalJson(inputs))};
 const fingerprint=createRuntimeFingerprint(platform,engineId,'repack-federation-js',components);
 return {...fingerprint,profile,deviceGate:false,sourceCoverage:'conservative-authored-inputs-across-variants; not exact ABI',basePackageFingerprint:components.sharedDependencies,inputs:{dependencies,hermes,configuration:inputs,generated,nativeSources,shared:sharedInputs}};
}
