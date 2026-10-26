#!/usr/bin/env python3
"""Normal physical tarball/CLI consumers, then explicit native host policy variants.
No installed implementation source patch, workspace source links, devices or runtime.
"""
import argparse, datetime, hashlib, json, os, pathlib, plistlib, shutil, subprocess, tarfile, tempfile, zipfile
ROOT=pathlib.Path(__file__).resolve().parents[3]
NODE=pathlib.Path('/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node')
GRADLE=pathlib.Path.home()/'.gradle/wrapper/dists/gradle-9.0.0-bin/d6wjpkvcgsg3oed0qlfss3wgl/gradle-9.0.0/bin/gradle'
APP_ID='org.example.permissionsconsumer';NAME='PermissionsConsumer'
def sha(p):return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def main():
 p=argparse.ArgumentParser();p.add_argument('--packages',required=True);p.add_argument('--output',required=True);p.add_argument('--keep-workspace',action='store_true');a=p.parse_args()
 output=pathlib.Path(a.output).resolve();output.mkdir(parents=True,exist_ok=True);assert not (output/'verification.json').exists()
 archives=pathlib.Path(a.packages).resolve();work=pathlib.Path(tempfile.mkdtemp(prefix='foundation-permissions-installed-')).resolve();cli=work/'cli';consumer=work/NAME;cli.mkdir()
 env=dict(os.environ,PATH=str(NODE.parent)+os.pathsep+os.environ.get('PATH',''),JAVA_HOME='/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',ANDROID_HOME=str(pathlib.Path.home()/'Library/Android/sdk'))
 report={'status':'RUNNING','startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'toolSha256':sha(pathlib.Path(__file__).resolve()),'workspace':str(work),'consumer':str(consumer),'applicationId':APP_ID,'componentName':NAME,'scope':'Actual physical final npm archives + installed CLI, default and trusted host policy builds. No device/runtime or native package upgrade claim.','commands':[],'products':{}}
 def save(): (output/'verification.json').write_text(json.dumps(report,indent=2)+'\n')
 def run(argv,name,cwd=consumer):
  log=output/(name+'.log')
  with log.open('x') as f:r=subprocess.run([str(x) for x in argv],cwd=cwd,env=env,stdout=f,stderr=subprocess.STDOUT)
  report['commands'].append({'argv':[str(x) for x in argv],'cwd':str(cwd),'exitCode':r.returncode,'log':log.name,'sha256':sha(log)});save()
  if r.returncode:raise RuntimeError(name+': exit '+str(r.returncode))
  return log.read_text()
 def archive(name):
  matches=list(archives.glob(name+'-*.tgz'));assert len(matches)==1,(name,matches);return matches[0]
 def installed_proof():
  r={}
  for name in ['native-permissions','permissions','connectivity']:
   pkg=consumer/'node_modules/@foundation'/name;assert pkg.is_dir() and not pkg.is_symlink()
   tgz=archive('foundation-'+name);files={}
   with tarfile.open(tgz,'r:gz') as packed:
    for member in packed.getmembers():
     if not member.isfile():continue
     rel=pathlib.PurePosixPath(member.name).relative_to('package');target=pkg/str(rel)
     assert target.is_file() and not target.is_symlink();expected=hashlib.sha256(packed.extractfile(member).read()).hexdigest();assert sha(target)==expected,str(rel);files[str(rel)]=expected
   r[name]={'path':str(pkg),'version':json.loads((pkg/'package.json').read_text())['version'],'tarball':str(tgz),'tarballSha256':sha(tgz),'files':files,'isSourceSymlink':False}
  return r
 def inspect_android(label,configured):
  apk=consumer/'android/app/build/outputs/apk/debug/app-debug.apk';target=output/(NAME+'-'+label+'.apk');shutil.copy2(apk,target)
  analyzer=pathlib.Path.home()/'Library/Android/sdk/cmdline-tools/latest/bin/apkanalyzer'
  classes=run([analyzer,'dex','packages','--defined-only',target],label+'-classes');defined=[s.split('\t')[-1] for s in classes.splitlines() if s.startswith('C d ')]
  counts={n:defined.count(n) for n in ['org.foundation.permissions.FoundationPermissionsModule','org.foundation.permissions.FoundationPermissionsPackage','org.foundation.permissions.FoundationPermissionBroker','com.boilerplate.FoundationPermissionsModule']};assert list(counts.values())==[1,1,1,0]
  manifest=run([analyzer,'manifest','print',target],label+'-manifest');assert ('android.permission.CAMERA' in manifest)==configured
  application=run([analyzer,'dex','code','--class',APP_ID+'.MainApplication',target],label+'-application-code')
  registration=run([analyzer,'dex','code','--class','com.facebook.react.PackageList',target],label+'-registration-code')
  assert 'FoundationPermissionsPackage;-><init>()V' in registration
  assert ('SYSTEM_FEATURE_CAMERA_ANY' in application)==configured
  if configured:assert application.index('FoundationPermissionBroker;->configure')<application.index('ReactNativeApplicationEntryPoint;->loadReactNative')
  report['products'][label]={'path':str(target),'sha256':sha(target),'definedClassCounts':counts,'hasCameraPermission':configured,'actualZeroArgAutolinkDex':True,'nativeApplicationPolicy':'SYSTEM_FEATURE_CAMERA_ANY' if configured else 'No preconfiguration; zeroArg package freezes UNAVAILABLE','jsEntry':'Original generated Debug index.js; requires Metro for execution, not started here.'};save()
 def inspect_ios(label,configuration,camera):
  app=work/f'derived/Build/Products/{configuration}-iphonesimulator/{NAME}.app';assert (app/'main.jsbundle').stat().st_size>0
  binary=app/NAME;info=plistlib.loads((app/'Info.plist').read_bytes());deps=run(['otool','-L',binary],label+'-dependencies');symbols=run(['nm','-arch','arm64',binary],label+'-symbols')
  assert ('AVFoundation.framework' in deps)==camera and ('NSCameraUsageDescription' in info)==camera
  assert sum(s.rstrip().endswith('_OBJC_CLASS_$_FoundationPermissions') and ' U ' not in s for s in symbols.splitlines())==1
  if not camera:assert 'AVCaptureDevice' not in symbols
  target=output/(NAME+'-'+label+'.app.tgz');run(['tar','-czf',target,'-C',app.parent,app.name],label+'-archive')
  report['products'][label]={'archive':str(target),'sha256':sha(target),'nativeSha256':sha(binary),'bundleSha256':sha(app/'main.jsbundle'),'info':info,'permissionBridgeClassCount':1,'AVFoundationLinked':camera,'configuration':configuration,'jsEntry':'Original generated index.js, actual Release bundle embedded; no probe source replaced.'};save()
 def ios_build(label,config,camera):
  run(['xcodebuild','-workspace',f'ios/{NAME}.xcworkspace','-scheme',NAME,'-configuration',config,'-sdk','iphonesimulator','-destination','generic/platform=iOS Simulator','-derivedDataPath',work/'derived','CODE_SIGNING_ALLOWED=NO','ARCHS=arm64','build'],label+'-build')
  inspect_ios(label,config,camera)
 try:
  inputs={n:archive(n) for n in ['foundation-native-consumer','foundation-connectivity','foundation-native-permissions','foundation-permissions']};report['inputArchives']={n:{'path':str(p),'sha256':sha(p)} for n,p in inputs.items()};save()
  (cli/'package.json').write_text(json.dumps({'name':'permissions-consumer-launcher','private':True,'dependencies':{'@foundation/native-consumer':'file:'+str(inputs['foundation-native-consumer'])}},indent=2)+'\n')
  run(['npm','install','--no-audit','--no-fund'],'cli-install',cli)
  run([cli/'node_modules/.bin/foundation-native-consumer','--destination',consumer,'--name',NAME,'--application-id',APP_ID,'--package',inputs['foundation-connectivity'],'--platforms','android,ios'],'generate',work)
  generated={str(p.relative_to(consumer)):sha(p) for p in sorted(consumer.rglob('*')) if p.is_file()};report['generatedHashes']=generated;report['originalGeneratedInfo']=plistlib.loads((consumer/f'ios/{NAME}/Info.plist').read_bytes())
  meta=consumer/'package.json';m=json.loads(meta.read_text());m['dependencies'].update({'@foundation/native-permissions':'file:'+str(inputs['foundation-native-permissions']),'@foundation/permissions':'file:'+str(inputs['foundation-permissions'])});meta.write_text(json.dumps(m,indent=2)+'\n')
  run(['npm','install','--no-audit','--no-fund'],'consumer-install');report['installed']=installed_proof();report['lockSha256']=sha(consumer/'package-lock.json')
  config=json.loads(run([NODE,'node_modules/react-native/cli.js','config'],'actual-rn-config'));dep=config['dependencies']['@foundation/native-permissions'];assert pathlib.Path(dep['root']).resolve()==consumer/'node_modules/@foundation/native-permissions';android=dep['platforms']['android'];assert android['packageImportPath']=='import org.foundation.permissions.FoundationPermissionsPackage;' and android['packageInstance']=='new FoundationPermissionsPackage()';assert pathlib.Path(android['sourceDir']).resolve()==consumer/'node_modules/@foundation/native-permissions/android';assert pathlib.Path(dep['platforms']['ios']['podspecPath']).resolve()==consumer/'node_modules/@foundation/native-permissions/FoundationNativePermissions.podspec';report['actualAutolink']=dep;save()
  run([GRADLE,'-p','android',':foundation_native-permissions:assembleRelease',':app:assembleDebug','--console=plain'],'default-android-build');inspect_android('android-default',False)
  aars=list((consumer/'node_modules/@foundation/native-permissions/android/build/outputs/aar').glob('*-release.aar'));assert len(aars)==1;target=output/'installed-native-permissions-release.aar';shutil.copy2(aars[0],target);report['products']['installedAar']={'path':str(target),'sha256':sha(target)}
  run(['pod','install','--no-repo-update'],'default-pod-install',consumer/'ios');report['postDefaultPodInfo']=plistlib.loads((consumer/f'ios/{NAME}/Info.plist').read_bytes());report['podInfoSemanticDiff']={k:{'generated':report['originalGeneratedInfo'].get(k),'afterPod':report['postDefaultPodInfo'].get(k)} for k in set(report['originalGeneratedInfo'])|set(report['postDefaultPodInfo']) if report['originalGeneratedInfo'].get(k)!=report['postDefaultPodInfo'].get(k)};report['defaultPodLock']=(consumer/'ios/Podfile.lock').read_text();assert 'FoundationNativePermissions/Production' in report['defaultPodLock'] and 'FoundationNativePermissions/Camera' not in report['defaultPodLock'];save()
  ios_build('ios-default-production','Release',False)
  application=consumer/('android/app/src/main/java/'+APP_ID.replace('.','/')+'/MainApplication.kt');before=application.read_text();application.write_text(before.replace('super.onCreate(); loadReactNative(this)','super.onCreate(); org.foundation.permissions.FoundationPermissionBroker.configure(org.foundation.permissions.PermissionsHostConfiguration(org.foundation.permissions.CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY)); loadReactNative(this)'))
  manifest=consumer/'android/app/src/main/AndroidManifest.xml';manifest.write_text(manifest.read_text().replace('  <uses-permission android:name="android.permission.INTERNET" />','  <uses-permission android:name="android.permission.INTERNET" />\n  <uses-permission android:name="android.permission.CAMERA" />'))
  report['androidOptInHostConfiguration']={'applicationSource':application.read_text(),'manifest':manifest.read_text(),'scope':'Only native init/configuration and required permission declaration; installed module/broker are never patched. Automatic registration remains zero-argument.'};save()
  run([GRADLE,'-p','android',':app:assembleDebug','--console=plain'],'camera-android-build');inspect_android('android-camera',True)
  # Native-only host configuration: retain generated Swift and original Production plist;
  # Camera gets a separate purpose-bearing plist, not an expanded Production plist.
  camera_plist=consumer/f'ios/{NAME}/Info.Camera.plist';values=plistlib.loads((consumer/f'ios/{NAME}/Info.plist').read_bytes());values['NSCameraUsageDescription']='Dedicated permission consumer camera acceptance';camera_plist.write_bytes(plistlib.dumps(values))
  ruby=work/'configure-host.rb';ruby.write_text("require 'xcodeproj'\np=Xcodeproj::Project.open('ios/"+NAME+".xcodeproj');p.add_build_configuration('Production',:release);t=p.targets.find{|v|v.name=='"+NAME+"'};c=t.add_build_configuration('Production',:release);c.build_settings=t.build_configurations.find{|v|v.name=='Release'}.build_settings.dup;t.build_configurations.each{|v|v.build_settings['INFOPLIST_FILE']=v.name=='Production' ? '"+NAME+"/Info.plist' : '"+NAME+"/Info.Camera.plist'};p.save\n")
  rubyenv=dict(env,GEM_HOME='/opt/homebrew/Cellar/cocoapods/1.17.0/libexec');r=subprocess.run(['ruby',str(ruby)],cwd=consumer,env=rubyenv,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True);(output/'configure-host.log').write_text(r.stdout);assert r.returncode==0
  pod=consumer/'ios/Podfile';podtext=pod.read_text();podtext="permissions_root = File.dirname(Pod::Executable.execute_command('node', ['--print', \"require.resolve('@foundation/native-permissions/package.json')\"]).strip)\nrequire File.join(permissions_root, 'ios/configure-host-variants')\n"+podtext
  podtext=podtext.replace('prepare_react_native_project!',"project '"+NAME+"', 'Debug'=>:debug, 'Release'=>:release, 'Production'=>:release\nprepare_react_native_project!")
  podtext=podtext.replace('  config = use_native_modules!',"  pod 'FoundationNativePermissions/HostVariants', :path => permissions_root\n  config = use_native_modules!")
  podtext=podtext.replace('    react_native_post_install(installer, config[:reactNativePath], :mac_catalyst_enabled => false)','    react_native_post_install(installer, config[:reactNativePath], :mac_catalyst_enabled => false)\n    FoundationPermissionsHostVariants.configure(installer, camera_configurations: [\'Debug\', \'Release\'])');pod.write_text(podtext)
  report['iosHostVariantsConfiguration']={'podfile':podtext,'cameraPurpose':values['NSCameraUsageDescription'],'productionPlistUnchangedByOptIn':True,'scope':'Installed helper and standard host config only. Generated Swift unchanged. No implementation copied.'};save()
  run(['pod','install','--no-repo-update'],'hostvariants-pod-install',consumer/'ios');report['hostVariantsPodLock']=(consumer/'ios/Podfile.lock').read_text();assert 'FoundationNativePermissions/HostVariants' in report['hostVariantsPodLock'] and 'FoundationNativePermissions/Production' not in report['hostVariantsPodLock'];save()
  ios_build('ios-camera-release','Release',True);ios_build('ios-host-production','Production',False)
  report['installedAfterBuild']=installed_proof();assert report['installedAfterBuild']==report['installed']
  swift=[p for p in generated if p.endswith('.swift')];assert all(sha(consumer/p)==generated[p] for p in swift);report['generatedSwiftUnchanged']=swift;report['defaultProductionScope']='Permission subspec Production in ordinary generated Release app, not a claim of distribution hardening for the entire generated host.'
  report['hostConfigurationDiffs']={p:{'originalGeneratedSha256':v,'currentSha256':sha(consumer/p)} for p,v in generated.items() if (consumer/p).is_file() and sha(consumer/p)!=v}
  report['status']='PASSED_BUILDS_ONLY';report['finishedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();save()
 except Exception as e:report['status']='FAILED';report['error']=str(e);save();raise
 finally:
  if not a.keep_workspace:shutil.rmtree(work)
  report['cleanup']={'workspace':str(work),'removed':not work.exists(),'retainedForAuthorizedSubsequentRuntime':a.keep_workspace,'sharedCachesRetained':True,'devicesUntouched':True};save()
if __name__=='__main__':main()
