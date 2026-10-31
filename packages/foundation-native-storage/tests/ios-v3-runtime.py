#!/usr/bin/env python3
"""Run isolated Storage OS resources against a compiled fixture authority.

No simulator erase/uninstall or user application/key manipulation. Reuses the
main build's response flags; all temporary build objects are removed on exit.
"""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import shlex
import subprocess
import tarfile
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[3]
SIMCTL = Path('/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/bin/simctl')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--device', required=True)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--legacy', action='store_true')
    parser.add_argument('--app-id')
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    archive = out / 'storage-v3-probe.app.tgz'
    if archive.exists():
        raise RuntimeError('Never overwrite an immutable probe archive; use a new round.')
    storage = ROOT / 'packages/foundation-native-storage/ios'
    fixture = ROOT / 'packages/foundation-native-storage/tests/fixtures/ios-v3-runtime.mm'
    sources = [storage / name for name in [
        'FoundationStorageLifecycleOwnerV3.h', 'FoundationStorageLifecycleOwnerV3.mm',
        'FoundationStorageProtectedSlotV3.h', 'FoundationStorageDomainHeadV3.h',
        'FoundationStorageScopeV3.h', 'FoundationStorageLegacyBarrierV3.h', 'FoundationStorageLegacyManifestV3.h',
        'FoundationResourceJsonV3.h', 'FoundationResourceJsonV3.mm',
        'ResourceSessionAuthorityV3.h', 'ResourceSessionAuthorityV3.m',
        'FoundationRecoverableMetadataCommit.h', 'FoundationSessionCrypto.h',
        'FoundationSessionCrypto.swift']]
    sources.append(fixture)
    def hashes():
        return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}
    before = hashes()
    run_id = str(uuid.uuid4())
    app_id = args.app_id or ('org.foundation.storage.v3legacyprobe' if args.legacy else 'org.foundation.storage.v3probe')
    binary_name = 'StorageV3Probe'
    with tempfile.TemporaryDirectory(prefix='foundation-storage-v3-probe-') as temporary, (out / 'build.log').open('w') as log:
        work = Path(temporary)
        app = work / (binary_name + '.app')
        app.mkdir()
        def run(command, timeout=120):
            log.write(shlex.join(map(str, command)) + '\n')
            log.flush()
            result = subprocess.run(list(map(str, command)), cwd=ROOT, capture_output=True, text=True, timeout=timeout)
            log.write(result.stdout + result.stderr)
            log.flush()
            if result.returncode:
                raise RuntimeError(f'Command failed ({result.returncode}); see {out / "build.log"}')
            return result.stdout.strip()
        sdk = run(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path'])
        response_dir = ROOT / 'artifacts/ios-derived/Build/Intermediates.noindex/Pods.build/Debug-iphonesimulator/FoundationNativeImage.build/Objects-normal/arm64'
        response = next(p for p in response_dir.glob('*common-args.resp') if '-std=c++' in p.read_text())
        common = [*shlex.split(response.read_text()), '-target', 'arm64-apple-ios15.1-simulator', '-isysroot', sdk, '-I' + str(storage)]
        objects = []
        for source in [storage / 'FoundationStorageLifecycleOwnerV3.mm', storage / 'FoundationResourceJsonV3.mm', storage / 'ResourceSessionAuthorityV3.m', fixture]:
            obj = work / (source.stem + '.o')
            run(['xcrun', 'clang++', '-x', 'objective-c++', *common, '-c', source, '-o', obj])
            objects.append(obj)
        swift = work / 'Crypto.o'
        run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios15.1-simulator', '-sdk', sdk, '-parse-as-library', '-emit-object', storage / 'FoundationSessionCrypto.swift', '-o', swift])
        entitlements = work / 'entitlements.plist'
        entitlements.write_bytes(plistlib.dumps({'application-identifier': 'LOCALTEST.' + app_id,
            'keychain-access-groups': ['LOCALTEST.' + app_id], 'get-task-allow': True}))
        run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios15.1-simulator', '-sdk', sdk, *objects, swift,
            '-Xlinker', '-lc++', '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__entitlements', '-Xlinker', entitlements,
            '-framework', 'Foundation', '-framework', 'UIKit', '-framework', 'Security', '-framework', 'CryptoKit', '-o', app / binary_name])
        (app / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': app_id, 'CFBundleName': binary_name,
            'CFBundleExecutable': binary_name, 'CFBundleVersion': '1', 'CFBundleShortVersionString': '1.0',
            'CFBundlePackageType': 'APPL', 'MinimumOSVersion': '15.1', 'UIDeviceFamily': [1, 2], 'UILaunchScreen': {}}))
        run(['codesign', '--force', '--sign', '-', app])
        if hashes() != before:
            raise RuntimeError('Production sources changed during build; no sealed claim.')
        subprocess.run([str(SIMCTL), 'terminate', args.device, app_id], capture_output=True)
        run([SIMCTL, 'install', args.device, app])
        run([SIMCTL, 'launch', args.device, app_id, '--probe-run-id', run_id, '--legacy', '1' if args.legacy else '0'])
        container = Path(run([SIMCTL, 'get_app_container', args.device, app_id, 'data']))
        native_result = container / 'Documents/storage-v3-result.json'
        deadline = time.monotonic() + 55
        result = None
        while time.monotonic() < deadline:
            if native_result.exists():
                candidate = json.loads(native_result.read_text())
                if candidate.get('runId') == run_id:
                    result = candidate
                    break
            time.sleep(0.1)
        if result is None:
            raise RuntimeError('Native probe did not publish this run result.')
        report = {'nativeResult': result, 'sourceSHA256': before, 'device': args.device, 'sdk': sdk,
            'compilerResponseSHA256': hashlib.sha256(response.read_bytes()).hexdigest(),
            'scope': 'Real Storage OS keychain/cipher/WAL/flock/CAS/GC/cleanup with compiled fixture authority, not complete NativeSession or bridge/device-upgrade acceptance'}
        (out / 'verification.json').write_text(json.dumps(report, indent=2) + '\n')
        if not result.get('passed'):
            raise RuntimeError(f'Native probe failed; see {out / "verification.json"}')
        with tarfile.open(archive, 'w:gz') as package:
            package.add(app, arcname=app.name)
        (out / 'archive.sha256').write_text(hashlib.sha256(archive.read_bytes()).hexdigest() + '  ' + archive.name + '\n')
        print(json.dumps({'passed': True, 'report': str(out / 'verification.json'), 'archive': str(archive)}))


if __name__ == '__main__':
    main()
