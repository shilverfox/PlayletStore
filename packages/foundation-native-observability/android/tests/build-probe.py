#!/usr/bin/env python3
"""Build only an isolated synthetic probe. Never installs, starts or changes an AVD."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--out', required=True, type=Path)
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
source = Path(__file__).resolve().parent
android = source.parent
sdk = Path(os.environ.get('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk')))
protobuf = Path(os.environ.get('FOUNDATION_PROTOBUF_JAR', str(Path.home() / '.local/share/foundation/toolchains/protobuf-javalite-4.36.2/protobuf-javalite-4.36.2.jar')))
assert hashlib.sha256(protobuf.read_bytes()).hexdigest() == '8f4f93d08cb37130ecb0bc69d376d7d27c36ff04ddb1bb27430b06caa9fa062e'
gradle = list((Path.home() / '.gradle/wrapper/dists/gradle-9.0.0-bin').glob('*/gradle-9.0.0/bin/gradle'))
assert len(gradle) == 1
with tempfile.TemporaryDirectory(prefix='foundation-diagnostics-probe-') as temporary:
    work = Path(temporary)
    (work / 'settings.gradle').write_text('''pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = 'FoundationDiagnosticsIsolatedProbe'
''')
    (work / 'build.gradle').write_text('''buildscript {
    repositories { google(); mavenCentral() }
    dependencies {
        classpath 'com.android.tools.build:gradle:8.12.0'
        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.20'
    }
}
apply plugin: 'com.android.application'
apply plugin: 'org.jetbrains.kotlin.android'\x20
android {
    namespace 'org.foundation.diagnostics.probe.r1'
    compileSdk 35
    defaultConfig {
        applicationId 'org.foundation.diagnostics.probe.r1'
        minSdk 24
        targetSdk 35
        versionCode 1
        versionName '1'
    }
    sourceSets.main {
        java.srcDirs = [%s]
        java.exclude '**/FoundationNativeDiagnosticsPackage.kt'
    }
    compileOptions { sourceCompatibility JavaVersion.VERSION_17; targetCompatibility JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = '17' }
}
dependencies { implementation files(%s) }
''' % (json.dumps(str(source / 'probe')), json.dumps(str(protobuf))))
    kotlin_sources = work / 'src/main/kotlin/org/foundation/observability'
    kotlin_sources.mkdir(parents=True)
    for production in (android / 'src/main/java/org/foundation/observability').glob('*.kt'):
        if production.name != 'FoundationNativeDiagnosticsPackage.kt':
            (kotlin_sources / production.name).symlink_to(production)
    manifest = work / 'src/main/AndroidManifest.xml'
    manifest.parent.mkdir(parents=True, exist_ok=True)
    manifest.write_text('''<manifest xmlns:android="http://schemas.android.com/apk/res/android">
<application android:name=".ProbeApplication" android:allowBackup="false" android:label="Diagnostics isolated probe">
<activity android:name=".MainActivity" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>
</application></manifest>''')
    libs = work / 'src/main/jniLibs/arm64-v8a'
    libs.mkdir(parents=True)
    toolchain = sdk / 'ndk/27.1.12297006/toolchains/llvm/prebuilt/darwin-x86_64/bin'
    native = libs / 'libfoundation_diagnostics_probe.so'
    commands = [
        [str(toolchain / 'aarch64-linux-android24-clang'), '-shared', '-fPIC', '-g', '-O0', '-Wl,--build-id=sha1', str(source / 'probe/probe.c'), '-o', str(native)],
        [str(gradle[0]), '--offline', '--no-daemon', '--max-workers=2', 'assembleDebug'],
    ]
    environment = dict(os.environ, JAVA_HOME='/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', ANDROID_HOME=str(sdk))
    with (args.out / 'build.log').open('w') as log:
        for index, command in enumerate(commands):
            if index == 1:
                notes = subprocess.check_output([str(toolchain / 'llvm-readelf'), '--notes', str(native)], text=True)
                identifiers = re.findall(r'Build ID:\s*([a-f0-9]+)', notes)
                assert len(identifiers) == 1
                generated = work / 'src/main/kotlin/org/foundation/diagnostics/probe/r1/ProbeNativeImages.kt'
                generated.parent.mkdir(parents=True)
                generated.write_text('package org.foundation.diagnostics.probe.r1\n' +
                    'object ProbeNativeImages { val values = listOf(org.foundation.observability.NativeDiagnosticImage(' +
                    json.dumps(native.name) + ', ' + json.dumps(identifiers[0]) + ')) }\n')
            completed = subprocess.run(command, cwd=work, env=environment, stdout=log, stderr=subprocess.STDOUT)
            if completed.returncode:
                raise SystemExit(completed.returncode)
    for artifact, name in [(work / 'build/outputs/apk/debug/FoundationDiagnosticsIsolatedProbe-debug.apk', 'diagnostics-probe.apk'), (native, native.name)]:
        # Build identity may vary by Gradle's archive naming; require an actual unique APK.
        if not artifact.exists() and name.endswith('.apk'):
            apks = list((work / 'build/outputs/apk/debug').glob('*.apk'))
            assert len(apks) == 1
            artifact = apks[0]
        destination = args.out / name
        assert not destination.exists(), 'immutable output exists'
        shutil.copyfile(artifact, destination)
    (args.out / 'build-inputs.json').write_text(json.dumps({'commands':commands, 'productionSources':str(android / 'src/main/java'), 'apkSha256':hashlib.sha256((args.out/'diagnostics-probe.apk').read_bytes()).hexdigest()}, indent=2)+'\n')
