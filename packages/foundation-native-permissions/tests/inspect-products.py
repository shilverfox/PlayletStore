#!/usr/bin/env python3
"""Archive and inspect actual repository build products; never installs or starts devices."""
import argparse, collections, hashlib, json, os, pathlib, plistlib, shutil, subprocess, zipfile
ROOT=pathlib.Path(__file__).resolve().parents[3]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def main():
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--platform',choices=['android','ios'],required=True);p.add_argument('--configuration',required=True);p.add_argument('--attempt',default='r1');a=p.parse_args()
 out=pathlib.Path(a.output).resolve();out.mkdir(parents=True,exist_ok=True);tag=a.platform+'-'+a.configuration.lower()+'-'+a.attempt
 report={'scope':'Actual main build product, native uniqueness, policy and JS-map inspection. No device execution or deployment.','toolSha256':sha(pathlib.Path(__file__).resolve()),'commands':[]}
 env=dict(os.environ,JAVA_HOME='/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home')
 def run(cmd,name,expected=0,filter_symbols=False):
  r=subprocess.run([str(x) for x in cmd],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
  body=r.stdout
  if filter_symbols:body='Filtered actual nm output (FoundationPermissions/Scanner/AVCapture); full stdout SHA256='+hashlib.sha256(body.encode()).hexdigest()+'\n'+'\n'.join(l for l in body.splitlines() if any(s in l for s in ['FoundationPermissions','FoundationRequestCameraPermission','FoundationScannerViewController','AVCapture','AVMediaType']))+'\n'
  (out/name).write_text(body);report['commands'].append({'argv':[str(x) for x in cmd],'exitCode':r.returncode,'log':name,'fullStdoutSha256':hashlib.sha256(r.stdout.encode()).hexdigest()})
  assert r.returncode==expected,(name,r.returncode,r.stdout[-2000:]);return r.stdout
 production=a.configuration=='Production'
 if a.platform=='android':
  assert production,'Android Debug was archived immediately after its build by a separate recorded command'
  src=ROOT/'apps/mobile/android/app/build/outputs/apk/production/app-production-unsigned.apk';artifact=out/('Boilerplate-permissions-production-unsigned-'+a.attempt+'.apk');shutil.copy2(src,artifact)
  analyzer=pathlib.Path.home()/'Library/Android/sdk/cmdline-tools/latest/bin/apkanalyzer'
  classes=run([analyzer,'dex','packages','--defined-only',artifact],tag+'-defined-classes.log')
  defined=[l.split('\t')[-1] for l in classes.splitlines() if l.startswith('C d ')]
  names=['org.foundation.permissions.FoundationPermissionsModule','org.foundation.permissions.FoundationPermissionsPackage','org.foundation.permissions.FoundationPermissionBroker','com.boilerplate.FoundationPermissionsModule','com.boilerplate.FoundationPermissionsPackage','com.boilerplate.FoundationScanActivity']
  counts={n:defined.count(n) for n in names};assert all(counts[n]==1 for n in names[:3]) and all(counts[n]==0 for n in names[3:])
  forbidden=[s for s in defined if s.startswith(('androidx.camera.','com.google.zxing.'))];assert not forbidden
  manifest=run([analyzer,'manifest','print',artifact],tag+'-manifest.log');assert 'android.permission.CAMERA' not in manifest and 'foundation-debug' not in manifest
  code=run([analyzer,'dex','code','--class','com.boilerplate.MainApplication',artifact],tag+'-application-dex.log')
  assert 'Lorg/foundation/permissions/CameraAvailability;->UNAVAILABLE' in code and 'Lorg/foundation/permissions/CameraAvailability;->SYSTEM_FEATURE_CAMERA_ANY' not in code
  run([pathlib.Path.home()/'Library/Android/sdk/build-tools/35.0.0/apksigner','verify','--verbose',artifact],tag+'-signature.log',expected=1)
  with zipfile.ZipFile(artifact) as z:
   entries=z.namelist();dupes=[n for n,c in collections.Counter(entries).items() if c>1];assert not dupes
   jni={n:hashlib.sha256(z.read(n)).hexdigest() for n in entries if n.endswith('/libfoundation_storage.so')};assert len(jni)==4
  report.update(artifact={'path':str(artifact),'sha256':sha(artifact)},definedClassCounts=counts,forbiddenCameraZxingClasses=forbidden,hasCameraPermission=False,productionPolicy='UNAVAILABLE in actual MainApplication DEX; generic permission request code retained in library but policy is frozen by native Application before JS.',unsignedVerificationExitCode=1,storageJni=jni)
  sm=ROOT/'apps/mobile/android/app/build/generated/sourcemaps/react/production/index.android.bundle.map';bundle=ROOT/'apps/mobile/android/app/build/generated/assets/react/production/index.android.bundle'
 else:
  app=ROOT/f'artifacts/ios-derived/Build/Products/{a.configuration}-iphonesimulator/Boilerplate.app';artifact=out/('Boilerplate-permissions-'+a.configuration.lower()+'-'+a.attempt+'.app.tgz')
  run(['tar','-czf',artifact,'-C',app.parent,app.name],tag+'-archive.log')
  info=plistlib.loads((app/'Info.plist').read_bytes());binary=app/info['CFBundleExecutable']
  architectures=run(['lipo','-archs',binary],tag+'-architectures.log').split();deps=run(['otool','-L',binary],tag+'-dependencies.log')
  assert ('AVFoundation.framework' in deps)!=production
  assert ('NSCameraUsageDescription' in info)!=production
  assert info['FoundationInternalHost']==('NO' if production else 'YES')
  counts={};library=ROOT/f'artifacts/ios-derived/Build/Products/{a.configuration}-iphonesimulator/FoundationNativePermissions/libFoundationNativePermissions.a';assert library.is_file()
  for arch in architectures:
   syms=run(['nm','-arch',arch,binary],tag+'-'+arch+'-symbols.log',filter_symbols=True)
   libsyms=run(['nm','-arch',arch,library],tag+'-'+arch+'-pod-symbols.log',filter_symbols=True)
   actual={'bridgeClass':sum(l.rstrip().endswith('_OBJC_CLASS_$_FoundationPermissions') and ' U ' not in l for l in syms.splitlines()),'scannerClass':sum(l.rstrip().endswith('_OBJC_CLASS_$_FoundationScannerViewController') and ' U ' not in l for l in syms.splitlines()),'podPublicFunction':sum(l.rstrip().endswith('_FoundationRequestCameraPermission') and ' U ' not in l for l in libsyms.splitlines()),'podBridgeClass':sum(l.rstrip().endswith('_OBJC_CLASS_$_FoundationPermissions') and ' U ' not in l for l in libsyms.splitlines()),'appPublicFunction':sum(l.rstrip().endswith('_FoundationRequestCameraPermission') and ' U ' not in l for l in syms.splitlines())}
   assert actual['bridgeClass']==actual['podBridgeClass']==actual['podPublicFunction']==1
   assert actual['scannerClass']==(0 if production else 1)
   if production:assert 'AVCapture' not in syms and 'AVCapture' not in libsyms
   counts[arch]=actual
  podarchive=out/('FoundationNativePermissions-'+a.configuration.lower()+'-'+a.attempt+'.a.tgz');run(['tar','-czf',podarchive,'-C',library.parent,library.name],tag+'-pod-archive.log')
  report.update(artifact={'path':str(artifact),'sha256':sha(artifact),'nativeSha256':sha(binary),'bundleSha256':sha(app/'main.jsbundle')},architectures=architectures,definedSymbolCounts=counts,hasAVFoundation='AVFoundation.framework' in deps,info=info,podLibrary={'archive':str(podarchive),'sha256':sha(podarchive),'librarySha256':sha(library)},signing='Existing fixed LOCALTEST Simulator ad-hoc Xcode build; see matching main-ios report. No device/production signing.')
  sm=app.parent/'main.jsbundle.map';bundle=app/'main.jsbundle'
  if not production:report['entry']='Original normal internal index.js entry; see build command log'
 shutil.copy2(sm,out/(tag+'.map'));shutil.copy2(bundle,out/(tag+'.bundle'))
 sourcemap=json.loads(sm.read_text());sdk=ROOT/'packages/foundation-permissions/dist/index.js'
 indexes=[i for i,s in enumerate(sourcemap['sources']) if 'foundation-permissions/dist/index.js' in s]
 assert indexes and not any('foundation-permissions/src/index.ts' in s for s in sourcemap['sources'])
 actual=hashlib.sha256(sourcemap['sourcesContent'][indexes[0]].encode()).hexdigest();assert actual==sha(sdk)
 report['js']={'sourceMap':tag+'.map','bundle':tag+'.bundle','sourceMapSha256':sha(sm),'bundleSha256':sha(bundle),'publicPermissionsSdkSource':sourcemap['sources'][indexes[0]],'actualSourceContentSha256':actual,'frozenDistSha256':sha(sdk)}
 if production:
  report['productionJsGraph']=json.loads(run(['/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node','tools/release-boundary/verify-js-graph.mjs',a.platform,sm,bundle],tag+'-js-graph.json'))
 report['status']='PASS'
 with (out/('main-'+a.platform+'-'+a.configuration.lower()+'-inspection-'+a.attempt+'.json')).open('x') as f:json.dump(report,f,indent=2);f.write('\n')
if __name__=='__main__':main()
