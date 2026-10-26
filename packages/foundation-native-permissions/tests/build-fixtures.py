#!/usr/bin/env python3
"""Compile unpublished source fixtures; not an installed package or OS UI test."""
import argparse, hashlib, json, os, pathlib, shutil, subprocess, tempfile, zipfile
ROOT = pathlib.Path(__file__).resolve().parents[3]
PACKAGE = ROOT / 'packages/foundation-native-permissions'
GRADLE = pathlib.Path.home() / '.gradle/wrapper/dists/gradle-9.0.0-bin/d6wjpkvcgsg3oed0qlfss3wgl/gradle-9.0.0/bin/gradle'

def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--output', required=True); parser.add_argument('--platform', choices=['android','ios'], required=True); args=parser.parse_args()
    out=pathlib.Path(args.output).resolve(); out.mkdir(parents=True, exist_ok=True)
    report={'scope':'Unpublished source fixture. No main host build, npm install, real permission UI, or runtime acceptance.', 'platform':args.platform,'executionToolSha256':sha(pathlib.Path(__file__).resolve()),'sourceHashes':{str(p.relative_to(ROOT)):sha(p) for p in sorted(PACKAGE.rglob('*')) if p.is_file() and ('/android/' in str(p) or '/ios/' in str(p))},'commands':[]}
    work=pathlib.Path(tempfile.mkdtemp(prefix='foundation-permissions-'+args.platform+'-'))
    def run(command, name, expected=0, env=None):
        p=subprocess.run([str(x) for x in command],cwd=work,env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
        (out/name).write_text(p.stdout)
        report['commands'].append({'argv':[str(x) for x in command],'exitCode':p.returncode,'log':name})
        if (expected==0 and p.returncode!=0) or (expected!=0 and p.returncode==0): raise RuntimeError(f'{name}: unexpected exit {p.returncode}')
        return p.stdout
    try:
        if args.platform=='android':
            shutil.copytree(PACKAGE/'android',work/'permissions')
            (work/'settings.gradle').write_text('pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\ndependencyResolutionManagement { repositories { google(); mavenCentral() } }\nrootProject.name="PermissionsSourceFixture"\ninclude(":permissions")\n')
            (work/'build.gradle').write_text('buildscript { repositories { google(); mavenCentral() }; dependencies { classpath "com.android.tools.build:gradle:8.12.0"; classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.20" } }\nsubprojects { configurations.configureEach { resolutionStrategy.force "com.facebook.react:react-android:0.84.0" } }\n')
            (work/'gradle.properties').write_text('android.useAndroidX=true\norg.gradle.jvmargs=-Xmx2g -Dfile.encoding=UTF-8\n')
            env=dict(os.environ, JAVA_HOME='/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', ANDROID_HOME=str(pathlib.Path.home()/'Library/Android/sdk'))
            run([GRADLE,'--offline','--console=plain',':permissions:assembleRelease'], 'android-aar-build.log',env=env)
            aar=work/'permissions/build/outputs/aar/permissions-release.aar'; product=out/'permissions-source-fixture-release.aar'; shutil.copy2(aar,product)
            with zipfile.ZipFile(product) as z:
                manifest=z.read('AndroidManifest.xml').decode(); (out/'android-aar-manifest.log').write_text(manifest)
                (work/'classes.jar').write_bytes(z.read('classes.jar'))
            classes=run([env['JAVA_HOME']+'/bin/jar','tf',work/'classes.jar'],'android-aar-classes.log')
            signatures=run([env['JAVA_HOME']+'/bin/javap','-classpath',work/'classes.jar','org.foundation.permissions.FoundationPermissionsPackage','org.foundation.permissions.FoundationPermissionsModule','org.foundation.permissions.FoundationPermissionBroker'],'android-aar-public-signatures.log')
            assert 'com/boilerplate/' not in classes and 'android.permission.CAMERA' not in manifest
            assert 'public org.foundation.permissions.FoundationPermissionsPackage();' in signatures
            assert all('org/foundation/permissions/'+n in classes for n in ['FoundationPermissionBroker.class','FoundationPermissionsModule.class','PermissionsHostConfiguration.class'])
            report['inspection']={'noHostNamespace':True,'noCameraManifestPermission':True,'javaNoArgPackageConstructor':True,'sourceFixtureReactVersion':'0.84.0','productionAvailability':'Default UNAVAILABLE; same library source is used by future native variant configuration.'}
            report['products']={product.name:sha(product)}
        else:
            # Only React declarations/macros are controlled. UIKit/AVFoundation/Foundation are the actual Simulator SDK.
            includes=work/'declarations/React'; includes.mkdir(parents=True)
            shutil.copy2(PACKAGE/'tests/ios-ports/React/RCTBridgeModule.h',includes/'RCTBridgeModule.h')
            sdk=run(['xcrun','--sdk','iphonesimulator','--show-sdk-path'],'ios-sdk.log').strip()
            common=['xcrun','clang++','-target','arm64-apple-ios15.1-simulator','-isysroot',sdk,'-std=c++20','-fobjc-arc','-fblocks','-Wno-deprecated-declarations','-dynamiclib','-I',work/'declarations','-I',PACKAGE/'ios']
            products={}; inspection={}
            for variant,source in [('Production','production/FoundationPermissionsProduction.mm'),('Camera','camera/FoundationPermissions.mm')]:
                product=out/('libFoundationPermissions'+variant+'.dylib')
                cmd=common+['-DFOUNDATION_PERMISSIONS_'+variant.upper()+'_VARIANT=1',PACKAGE/'ios'/source,'-framework','Foundation']
                if variant=='Camera': cmd+=['-framework','UIKit','-framework','AVFoundation']
                run(cmd+['-o',product], 'ios-'+variant.lower()+'-compile.log')
                deps=run(['otool','-L',product],'ios-'+variant.lower()+'-dependencies.log')
                symbols=run(['nm','-g',product],'ios-'+variant.lower()+'-symbols.log')
                # Function has C++ linkage in the original header/body. Match the retained exported identifier.
                assert 'FoundationRequestCameraPermission' in symbols and 'OBJC_CLASS_$_FoundationPermissions' in symbols
                if variant=='Production': assert 'AVFoundation.framework' not in deps and 'UIKit.framework' not in deps
                else: assert 'AVFoundation.framework' in deps and 'UIKit.framework' in deps
                products[product.name]=sha(product); inspection[variant]={'cameraPermissionSymbolExported':True,'AVFoundationDependency':'AVFoundation.framework' in deps,'UIKitDependency':'UIKit.framework' in deps,'reactRegistrationScope':'RCT declaration-only port, not full React-Core link'}
            run(common+['-DFOUNDATION_PERMISSIONS_CAMERA_VARIANT=1','-DFOUNDATION_PERMISSIONS_PRODUCTION_VARIANT=1',PACKAGE/'ios/camera/FoundationPermissions.mm','-framework','Foundation','-framework','UIKit','-framework','AVFoundation','-o',work/'invalid.dylib'],'ios-conflicting-variants-rejected.log',expected=1)
            spec=json.loads(run(['pod','ipc','spec',PACKAGE/'FoundationNativePermissions.podspec'],'ios-podspec.json'))
            assert spec['default_subspecs']=='Production' or spec['default_subspecs']==['Production']
            subs={x['name']:x for x in spec['subspecs']}; assert subs['Production']['frameworks']=='Foundation' or subs['Production']['frameworks']==['Foundation']
            assert not any('camera/' in s for s in subs['Production']['source_files'])
            inspection['podspecDefault']='Production';inspection['conflictingMacroSelectionRejected']=True
            report.update(inspection=inspection,products=products)
        report['status']='PASS'
    except Exception as e:
        report['status']='FAIL';report['error']=str(e);raise
    finally:
        shutil.rmtree(work); report['cleanup']={'temporaryWorkspace':str(work),'exists':work.exists(),'sharedGradleCacheRetained':True,'mainDerivedDataUntouched':True,'devicesUntouched':True}
        (out/(args.platform+'-fixture-report.json')).write_text(json.dumps(report,indent=2)+'\n')
if __name__=='__main__': main()
