#!/usr/bin/env python3
"""Actual CocoaPods/configuration/link fixture with a declaration-only React-Core port."""
import argparse, hashlib, json, os, pathlib, shutil, subprocess, tempfile
ROOT=pathlib.Path(__file__).resolve().parents[3]
PKG=ROOT/'packages/foundation-native-permissions'
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def main():
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--mode',choices=['host','default','conflicting'],default='host');a=p.parse_args()
 out=pathlib.Path(a.output).resolve();out.mkdir(parents=True,exist_ok=True)
 work=pathlib.Path(tempfile.mkdtemp(prefix='foundation-permissions-pods-'))
 report={'scope':'Real CocoaPods-generated target and actual Simulator SDK application links. React-Core is a declaration-only test port; no RN runtime or OS permission UI claim.','mode':a.mode,'executionToolSha256':sha(pathlib.Path(__file__).resolve()),'commands':[],'sourceHashes':{str(x.relative_to(PKG)):sha(x) for x in sorted(PKG.rglob('*')) if x.is_file() and ('/ios/' in str(x) or x.suffix=='.podspec')}}
 env=dict(os.environ,GEM_HOME='/opt/homebrew/Cellar/cocoapods/1.17.0/libexec')
 def run(cmd,name,expected=0):
  r=subprocess.run([str(x) for x in cmd],cwd=work,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
  (out/name).write_text(r.stdout);report['commands'].append({'argv':[str(x) for x in cmd],'exitCode':r.returncode,'log':name})
  if (expected==0 and r.returncode!=0) or (expected!=0 and r.returncode==0):raise RuntimeError(f'{name}: unexpected exit {r.returncode}')
  return r.stdout
 try:
  shutil.copytree(PKG/'ios',work/'Permissions/ios');shutil.copy2(PKG/'FoundationNativePermissions.podspec',work/'Permissions/FoundationNativePermissions.podspec');shutil.copy2(PKG/'package.json',work/'Permissions/package.json')
  (work/'ReactCore/React').mkdir(parents=True);shutil.copy2(PKG/'tests/ios-ports/React/RCTBridgeModule.h',work/'ReactCore/React/RCTBridgeModule.h')
  (work/'ReactCore/React-Core.podspec').write_text("Pod::Spec.new do |s|\n s.name='React-Core';s.version='0.84.0';s.summary='Test-only React declaration port';s.homepage='https://example.invalid';s.license={:type=>'UNLICENSED'};s.author='Tests';s.source={:git=>'https://example.invalid'};s.platform=:ios,'15.1';s.source_files='React/*.h';s.header_dir='React';s.frameworks='Foundation'\nend\n")
  (work/'main.mm').write_text('#import <FoundationNativePermissions/FoundationPermissions.h>\nint main(){@autoreleasepool{Class c=FoundationPermissions.class;void (*volatile f)(void(^)(NSString*))=FoundationRequestCameraPermission;return c&&f?0:1;}}\n')
  (work/'project.rb').write_text("require 'xcodeproj'\np=Xcodeproj::Project.new('Host.xcodeproj');p.add_build_configuration('Production',:release);t=p.new_target(:application,'Host',:ios,'15.1');t.add_build_configuration('Production',:release);t.source_build_phase.add_file_reference(p.main_group.new_file('main.mm'));t.build_configurations.each{|c|c.build_settings['PRODUCT_BUNDLE_IDENTIFIER']='org.example.permissionfixture';c.build_settings['GENERATE_INFOPLIST_FILE']='YES';c.build_settings['CLANG_CXX_LANGUAGE_STANDARD']='c++20';c.build_settings['CODE_SIGNING_ALLOWED']='NO';c.build_settings['ENABLE_DEBUG_DYLIB']='NO'};p.save;s=Xcodeproj::XCScheme.new;s.add_build_target(t);s.set_launch_target(t);s.save_as('Host.xcodeproj','Host',true)\n")
  run(['ruby','project.rb'],'project-generation.log')
  deps="pod 'FoundationNativePermissions/HostVariants', :path=>'Permissions'" if a.mode=='host' else ("pod 'FoundationNativePermissions/Camera', :path=>'Permissions'\n pod 'FoundationNativePermissions/Production', :path=>'Permissions'" if a.mode=='conflicting' else "pod 'FoundationNativePermissions', :path=>'Permissions'")
  hook="post_install do |installer|\n FoundationPermissionsHostVariants.configure(installer, camera_configurations: ['Debug','Release'])\nend\n" if a.mode=='host' else ''
  (work/'Podfile').write_text("require_relative 'Permissions/ios/configure-host-variants'\nplatform :ios,'15.1'\nproject 'Host', 'Debug'=>:debug, 'Release'=>:release, 'Production'=>:release\ntarget 'Host' do\n pod 'React-Core', :path=>'ReactCore'\n "+deps+"\nend\n"+hook)
  run(['pod','install','--no-repo-update'],'pod-install.log')
  (work/'inspect.rb').write_text("require 'xcodeproj';require 'json'\np=Xcodeproj::Project.open('Pods/Pods.xcodeproj');t=p.targets.find{|v|v.name=='FoundationNativePermissions'};puts JSON.pretty_generate({sources:t.source_build_phase.files_references.map(&:path),configurations:t.build_configurations.to_h{|c|[c.name,c.build_settings]},aggregateConfigs:Dir['Pods/Target Support Files/Pods-Host/*.xcconfig'].to_h{|f|[File.basename(f),File.read(f)]}})\n")
  inspection=json.loads(run(['ruby','inspect.rb'],'generated-pods-inspection.json'))
  report['products']={};report['configurations']={}
  for config in (['Debug'] if a.mode=='conflicting' else ['Debug','Release','Production']):
   cmd=['xcodebuild','-workspace','Host.xcworkspace','-scheme','Host','-configuration',config,'-sdk','iphonesimulator','-destination','generic/platform=iOS Simulator','-derivedDataPath',work/'derived','CODE_SIGNING_ALLOWED=NO','ARCHS=arm64','build']
   log=run(cmd,'build-'+config+'.log',expected=1 if a.mode=='conflicting' else 0)
   if a.mode=='conflicting':
    assert 'conflicting FoundationNativePermissions source variant' in log or 'Select exactly one FoundationNativePermissions variant' in log
    report['conflictingVariantsRejected']=True;continue
   app=work/'derived/Build/Products'/f'{config}-iphonesimulator/Host.app/Host'
   deps=run(['otool','-L',app],'link-'+config+'.log');symbols=run(['nm','-g',app],'symbols-'+config+'.log')
   assert sum('OBJC_CLASS_$_FoundationPermissions' in s and ' U ' not in s for s in symbols.splitlines())==1
   assert sum('FoundationRequestCameraPermission' in s and ' U ' not in s for s in symbols.splitlines())==1
   camera=a.mode=='host' and config!='Production'
   assert ('AVFoundation.framework' in deps)==camera
   compiledCamera=any(l.startswith('CompileC ') and '/camera/FoundationPermissions.mm' in l for l in log.splitlines())
   compiledProduction=any(l.startswith('CompileC ') and '/production/FoundationPermissionsProduction.mm' in l for l in log.splitlines())
   assert compiledCamera==camera and compiledProduction!=camera
   product=out/f'Host-{config}.app.tgz';run(['tar','-czf',product,'-C',app.parent.parent,app.parent.name],'archive-'+config+'.log')
   report['products'][product.name]=sha(product);report['configurations'][config]={'variant':'Camera' if camera else 'Production','cameraSourceCompiled':compiledCamera,'productionSourceCompiled':compiledProduction,'AVFoundationLinked':'AVFoundation.framework' in deps,'oneBridgeClassAndNativeFunction':True}
  report['status']='PASS'
 except Exception as e:report['status']='FAIL';report['error']=str(e);raise
 finally:
  shutil.rmtree(work);report['cleanup']={'workspace':str(work),'removed':not work.exists(),'sharedCachesRetained':True,'devicesUntouched':True}
  (out/'verification.json').write_text(json.dumps(report,indent=2)+'\n')
if __name__=='__main__':main()
