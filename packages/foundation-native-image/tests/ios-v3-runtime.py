#!/usr/bin/env python3
"""Install an isolated Image V3 native probe without resetting simulator data.

Requires the main iOS Pod build's compiler response file. NativeSession authority
is an explicit compiled fixture; OS crypto/WAL/network/decoder/view IO are real.
"""
import argparse
import hashlib
import http.server
import json
import os
from pathlib import Path
import plistlib
import shlex
import shutil
import subprocess
import tarfile
import tempfile
import threading
import time
import uuid

ROOT = Path(__file__).resolve().parents[3]
SIMCTL = Path('/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/bin/simctl')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--device', required=True)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    archive = out / 'image-v3-probe.app.tgz'
    if archive.exists():
        raise RuntimeError('Final archive already exists; use a new output path, never overwrite it.')
    image = ROOT / 'packages/foundation-native-image/ios'
    storage = ROOT / 'packages/foundation-native-storage/ios'
    fixture = ROOT / 'packages/foundation-native-image/tests/fixtures/ios-v3-runtime.mm'
    sources = [image / 'FoundationImageLifecycleOwnerV3.mm', image / 'FoundationImageHostConfiguration.mm',
               image / 'FoundationImageLifecycleOwnerV3.h', image / 'FoundationImageHostConfiguration.h',
               storage / 'FoundationResourceJsonV3.mm', storage / 'FoundationResourceJsonV3.h',
               storage / 'ResourceSessionAuthorityV3.m', storage / 'ResourceSessionAuthorityV3.h',
               storage / 'FoundationRecoverableMetadataCommit.h', storage / 'FoundationSessionCrypto.swift', fixture]
    hashes = lambda: {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}
    before = hashes()
    run_id = str(uuid.uuid4())
    app_id = 'org.foundation.image.v3probe'
    binary_name = 'ImageV3Probe'
    stats = {'image': 0, 'slow': 0, 'slowResponseAttempted': 0}
    body = (ROOT / 'apps/mobile/ios/Boilerplate/Images.xcassets/AppIcon.appiconset/Icon-App-29x29@2x.png').read_bytes()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            slow = self.path == '/slow.png'
            if self.path not in ('/image.png', '/slow.png'):
                self.send_error(404)
                return
            stats['slow' if slow else 'image'] += 1
            self.send_response(200)
            self.send_header('Content-Type', 'image/png')
            self.send_header('Cache-Control', 'max-age=300')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if slow:
                time.sleep(1.0)
                stats['slowResponseAttempted'] += 1
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix='foundation-image-v3-probe-') as temporary, (out / 'build.log').open('w') as log:
            work = Path(temporary)
            (work / 'FoundationNativeStorage').symlink_to(storage, target_is_directory=True)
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
            response = ROOT / 'artifacts/ios-derived/Build/Intermediates.noindex/Pods.build/Debug-iphonesimulator/FoundationNativeImage.build/Objects-normal/arm64/af3fcb34312c57c0f52879cdce924b91-common-args.resp'
            common = ['-target', 'arm64-apple-ios15.1-simulator', '-isysroot', sdk, *shlex.split(response.read_text()), '-I' + str(work), '-I' + str(image)]
            objects = []
            for source in [image / 'FoundationImageLifecycleOwnerV3.mm', image / 'FoundationImageHostConfiguration.mm', storage / 'FoundationResourceJsonV3.mm', storage / 'ResourceSessionAuthorityV3.m', fixture]:
                obj = work / (source.stem + '.o')
                run(['xcrun', 'clang++', '-x', 'objective-c++', *common, '-c', source, '-o', obj])
                objects.append(obj)
            swift = work / 'Crypto.o'
            run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios15.1-simulator', '-sdk', sdk, '-parse-as-library', '-emit-object', storage / 'FoundationSessionCrypto.swift', '-o', swift])
            entitlements = work / 'entitlements.plist'
            entitlements.write_bytes(plistlib.dumps({'application-identifier': 'LOCALTEST.' + app_id, 'keychain-access-groups': ['LOCALTEST.' + app_id], 'get-task-allow': True}))
            run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios15.1-simulator', '-sdk', sdk, *objects, swift,
                 '-Xlinker', '-lc++', '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__entitlements', '-Xlinker', entitlements,
                 '-framework', 'Foundation', '-framework', 'UIKit', '-framework', 'CoreGraphics', '-framework', 'ImageIO', '-framework', 'Security', '-framework', 'CryptoKit', '-o', app / binary_name])
            (app / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': app_id, 'CFBundleName': binary_name, 'CFBundleExecutable': binary_name, 'CFBundleVersion': '1', 'CFBundleShortVersionString': '1.0', 'CFBundlePackageType': 'APPL', 'MinimumOSVersion': '15.1', 'UIDeviceFamily': [1, 2], 'NSAppTransportSecurity': {'NSAllowsArbitraryLoads': True}, 'UILaunchScreen': {}}))
            run(['codesign', '--force', '--sign', '-', app])
            if hashes() != before:
                raise RuntimeError('Native sources changed during the build; no sealed acceptance claim.')
            # Only this fixture process is terminated. No uninstall, erase or key deletion.
            subprocess.run([str(SIMCTL), 'terminate', args.device, app_id], capture_output=True)
            run([SIMCTL, 'install', args.device, app])
            fixture_url = f'http://127.0.0.1:{server.server_port}/image.png'
            run([SIMCTL, 'launch', args.device, app_id, '--fixture-url', fixture_url, '--probe-run-id', run_id])
            container = Path(run([SIMCTL, 'get_app_container', args.device, app_id, 'data']))
            native_result = container / 'Documents/image-v3-result.json'
            deadline = time.monotonic() + 45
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
            report = {'nativeResult': result, 'fixtureHTTP': stats, 'sourceSHA256': before,
                      'compilerResponseSHA256': hashlib.sha256(response.read_bytes()).hexdigest(),
                      'device': args.device, 'sdk': sdk, 'scope': 'Image OS producer with compiled fixture authority; not complete NativeSession integration'}
            (out / 'verification.json').write_text(json.dumps(report, indent=2) + '\n')
            if not result.get('passed') or stats['slow'] < 1 or stats['slowResponseAttempted'] < 1:
                raise RuntimeError(f'Native probe failed; see {out / "verification.json"}')
            with tarfile.open(archive, 'w:gz') as package:
                package.add(app, arcname=app.name)
            (out / 'archive.sha256').write_text(hashlib.sha256(archive.read_bytes()).hexdigest() + '  ' + archive.name + '\n')
            print(json.dumps({'passed': True, 'report': str(out / 'verification.json'), 'archive': str(archive)}))
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
