import {readFileSync,existsSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readHostAcceptance} from './host-acceptance.mjs';
import {readHostModuleDeclarations} from './host-module-declarations.mjs';
import {createRuntimeFingerprint,sha256,canonicalJson} from '../module-contracts/artifact-manifest.mjs';
const defaultRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
function sourceInventory(directory,root) {
 if(!existsSync(directory)) throw new Error(`Missing generated/source inputs: ${directory}`);
 const files={};
 function walk(dir) {
  for(const item of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
   const file=path.join(dir,item.name);
   if(item.isDirectory()) walk(file);
   else if(item.isFile() && (/\.(h|hpp|cpp|mm|m|java|tsx?|kt|swift)$/.test(item.name) || item.name==='CMakeLists.txt')) {
    const bytes=readFileSync(file,'utf8').replaceAll(root,'<WORKSPACE>');
    files[path.relative(root,file).split(path.sep).join('/')]=sha256(bytes);
   }
  }
 }
 walk(directory);
 if(!Object.keys(files).length) throw new Error(`No code/source inputs: ${directory}`);
 return files;
}
export function describeRuntime(platform,root=defaultRoot) {
 if(!['android','ios'].includes(platform)) throw new Error('No verified runtime baseline for this platform');
 readHostModuleDeclarations(root);
 readHostAcceptance(root);
 const app=path.join(root,'apps/mobile');
 const pkg=JSON.parse(readFileSync(path.join(app,'package.json'),'utf8'));
 const dependencies=Object.fromEntries(Object.keys(pkg.dependencies).sort().map(name=>{
  const installed=JSON.parse(readFileSync(path.join(app,'node_modules',name,'package.json'),'utf8'));
  return [name,installed.version];
 }));
 const hermes=readFileSync(path.join(app,'node_modules/react-native/sdks/hermes-engine/version.properties'),'utf8').trim();
 const engineId=`hermes-config:${hermes.split('\n').map(line=>line.split('=')[1]).join('+')}`;
 const common=['yarn.lock','rspack.config.mjs','babel.config.js','host-modules.json','module-host-acceptance.json','index.module-acceptance.js','src/foundation/host-acceptance.ts','src/foundation/ModuleAcceptanceRoot.tsx','src/foundation/BootHost.tsx','src/foundation/ReleaseHost.tsx','src/foundation/host-control-services.ts','src/foundation/host-configuration.ts','src/foundation/HostContext.tsx'];
 const native=platform==='android'
  ? ['android/gradle.properties','android/build.gradle','android/app/build.gradle','android/settings.gradle','android/gradle/wrapper/gradle-wrapper.properties','android/app/src/main/AndroidManifest.xml']
  : ['ios/Podfile','ios/Podfile.lock','ios/Boilerplate.xcodeproj/project.pbxproj','ios/Boilerplate/Info.plist'];
 const inputs=Object.fromEntries([...common,...native].map(file=>{
  const candidate=path.join(app,file);
  if(!existsSync(candidate)) throw new Error(`Missing baseline input: ${file}`);
  return [file,sha256(file==='module-host-acceptance.json'?readFileSync(candidate):readFileSync(candidate,'utf8').replaceAll(root,'<WORKSPACE>'))];
 }));
 inputs['packages/foundation-module-runtime/src/host-declarations.ts']=sha256(readFileSync(path.join(root,'packages/foundation-module-runtime/src/host-declarations.ts')));
 inputs['tooling/host-module-declarations.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/host-module-declarations.mjs')));
 for(const file of ['packages/tooling/host-acceptance.mjs','packages/tooling/compile-host-acceptance.mjs','packages/foundation-module-runtime/src/host-acceptance.ts','packages/foundation-config/src/schema.ts'])inputs[file]=sha256(readFileSync(path.join(root,file)));
 inputs['tooling/module-definitions.mjs']=sha256(readFileSync(path.join(root,'packages/tooling/module-definitions.mjs')));
 const generated=sourceInventory(path.join(app,platform==='android'?'android/app/build/generated/autolinking':'ios/build/generated/ios'),root);
 if(platform==='android') {
  for(const name of Object.keys(dependencies)) {
   const dir=path.join(app,'node_modules',name,'android/build/generated/source/codegen');
   if(existsSync(dir)) Object.assign(generated,sourceInventory(dir,root));
  }
 }
 const sdk=sourceInventory(path.join(root,'packages/foundation-sdk/src'),root);
 const core=sourceInventory(path.join(root,'packages/foundation-core/src'),root);
 const nativeSources=sourceInventory(path.join(app,platform==='android'?'android/app/src/main':'ios/Boilerplate'),root);
 const sdkPackages={};
 for(const entry of readdirSync(path.join(root,'packages'),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
  const src=path.join(root,'packages',entry.name,'src');
  if(entry.isDirectory() && entry.name.startsWith('foundation-') && existsSync(src)) sdkPackages[entry.name]=sourceInventory(src,root);
 }
 const sharedInputs={react:dependencies.react,reactNative:dependencies['react-native'],sdk,core,sdkPackages};
 const components={rn:sha256(dependencies['react-native']),engine:sha256(hermes),nativeDependencies:sha256(canonicalJson({dependencies,nativeSources})),codegen:sha256(canonicalJson(generated)),sharedDependencies:sha256(canonicalJson(sharedInputs)),configuration:sha256(canonicalJson(inputs))};
 const fingerprint=createRuntimeFingerprint(platform,engineId,'repack-federation-js',components);
 return {...fingerprint,basePackageFingerprint:components.sharedDependencies,inputs:{dependencies,hermes,configuration:inputs,generated,nativeSources,shared:sharedInputs}};
}
