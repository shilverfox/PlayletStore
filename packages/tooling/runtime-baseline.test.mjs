import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, cp, symlink, appendFile, rm, realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {describeRuntime} from './runtime-baseline.mjs';
test('unverified Harmony runtime cannot get Android baseline',()=>assert.throws(()=>describeRuntime('harmony'),/No verified/));
test('platforms have separate repeatable runtime identities',()=>{
 const android=describeRuntime('android');
 assert.deepEqual(android,describeRuntime('android'));
 assert.notEqual(android.runtimeId,describeRuntime('ios').runtimeId);
 assert.equal(android.inputs.dependencies['react-native'],'0.84.0');
});

test('actual foundation policy/connectivity SDK source changes invalidate both runtime and shared fingerprint', async t => {
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
 const fixture=await realpath(await mkdtemp(path.join(tmpdir(),'foundation-baseline-')));
 t.after(()=>rm(fixture,{recursive:true,force:true}));
 const app=path.join(fixture,'apps/mobile');
 await mkdir(app,{recursive:true});
 await symlink(path.join(root,'apps/mobile/node_modules'),path.join(app,'node_modules'),'dir');
 const files=['package.json','yarn.lock','rspack.config.mjs','babel.config.js','host-modules.json','module-host-acceptance.json','index.module-acceptance.js','src/foundation/host-acceptance.ts','src/foundation/ModuleAcceptanceRoot.tsx','src/foundation/BootHost.tsx','src/foundation/ReleaseHost.tsx','src/foundation/host-control-services.ts','src/foundation/host-configuration.ts','src/foundation/HostContext.tsx','android/gradle.properties','android/build.gradle','android/app/build.gradle','android/settings.gradle','android/gradle/wrapper/gradle-wrapper.properties','android/app/src/main/AndroidManifest.xml','ios/Podfile','ios/Podfile.lock','ios/Boilerplate.xcodeproj/project.pbxproj','ios/Boilerplate/Info.plist'];
 for(const file of files){await mkdir(path.dirname(path.join(app,file)),{recursive:true});await cp(path.join(root,'apps/mobile',file),path.join(app,file));}
 for(const dir of ['android/app/src/main','android/app/build/generated/autolinking','ios/Boilerplate','ios/build/generated/ios'])await cp(path.join(root,'apps/mobile',dir),path.join(app,dir),{recursive:true});
 await cp(path.join(root,'modules'),path.join(fixture,'modules'),{recursive:true});
 await mkdir(path.join(fixture,'packages'),{recursive:true});
 await mkdir(path.join(fixture,'packages/tooling'),{recursive:true});
 await cp(path.join(root,'packages/tooling/module-definitions.mjs'),path.join(fixture,'packages/tooling/module-definitions.mjs'));
 await cp(path.join(root,'packages/tooling/host-module-declarations.mjs'),path.join(fixture,'packages/tooling/host-module-declarations.mjs'));
 for(const file of ['host-acceptance.mjs','compile-host-acceptance.mjs'])await cp(path.join(root,'packages/tooling',file),path.join(fixture,'packages/tooling',file));
 const {readdir}=await import('node:fs/promises');
 for(const dir of await readdir(path.join(root,'packages'),{withFileTypes:true})) {
  if(!dir.isDirectory()||!dir.name.startsWith('foundation-'))continue;
  try {await cp(path.join(root,'packages',dir.name,'src'),path.join(fixture,'packages',dir.name,'src'),{recursive:true});} catch(e){if(e.code!=='ENOENT')throw e;}
 }
 for(const platform of ['android','ios']) {
  const before=describeRuntime(platform,fixture);
  assert.ok(before.inputs.shared.sdkPackages['foundation-module-policy']);
  assert.ok(before.inputs.shared.sdkPackages['foundation-connectivity']);
  const input=path.join(fixture,'packages/foundation-module-policy/src/index.ts');
  await appendFile(input,'\n// real policy contract input changed for regression\n');
  const after=describeRuntime(platform,fixture);
  assert.notEqual(after.runtimeId,before.runtimeId);
  assert.notEqual(after.basePackageFingerprint,before.basePackageFingerprint);
  assert.equal(after.components.nativeDependencies,before.components.nativeDependencies);
  assert.deepEqual(after,describeRuntime(platform,fixture));
  const guideKey='packages/foundation-app-upgrade/src/UpgradeGuide.tsx';
  assert.ok(after.inputs.shared.sdkPackages['foundation-app-upgrade'][guideKey]);
  await appendFile(path.join(fixture,guideKey),'\n// public SDK renderer changed for compatibility regression\n');
  const afterGuide=describeRuntime(platform,fixture);
  assert.notEqual(afterGuide.runtimeId,after.runtimeId);
  assert.notEqual(afterGuide.basePackageFingerprint,after.basePackageFingerprint);
  assert.notEqual(afterGuide.components.sharedDependencies,after.components.sharedDependencies);
  assert.equal(afterGuide.components.nativeDependencies,after.components.nativeDependencies);
  assert.deepEqual(afterGuide,describeRuntime(platform,fixture));
  await appendFile(path.join(fixture,'packages/foundation-module-runtime/src/host-declarations.ts'),'\n// explicit compiled declaration policy changed\n');
  const afterHostPolicy=describeRuntime(platform,fixture);
  assert.notEqual(afterHostPolicy.components.configuration,afterGuide.components.configuration);
  assert.notEqual(afterHostPolicy.runtimeId,afterGuide.runtimeId);
  await appendFile(path.join(app,'host-modules.json'),'\n');
  const afterHostRegistry=describeRuntime(platform,fixture);
  assert.notEqual(afterHostRegistry.components.configuration,afterHostPolicy.components.configuration);
  assert.notEqual(afterHostRegistry.runtimeId,afterHostPolicy.runtimeId);
 }
});
