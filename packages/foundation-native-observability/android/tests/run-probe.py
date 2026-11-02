#!/usr/bin/env python3
"""Explicit synthetic probe-only device acceptance. Never launches the protected host."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

PACKAGE = 'org.foundation.diagnostics.probe.r1'
PROTECTED = 'org.foundation.debug.v3qualification.r1'
parser = argparse.ArgumentParser()
parser.add_argument('--serial', required=True)
parser.add_argument('--apk', required=True, type=Path)
parser.add_argument('--out', required=True, type=Path)
parser.add_argument('--protected-reference', required=True, type=Path)
parser.add_argument('--reset-probe', action='store_true')
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
adb = Path(os.environ.get('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk'))) / 'platform-tools/adb'


def command(*words, check=True, binary=False):
    return subprocess.run([str(adb), '-s', args.serial, *words], capture_output=True,
                          text=not binary, check=check, timeout=40)


def shell(*words, check=True):
    return command('shell', *words, check=check).stdout.strip()


def save(name, value):
    (args.out / name).write_text(json.dumps(value, indent=2) + '\n')


def read(name):
    return json.loads(shell('run-as', PACKAGE, 'cat', name))


def queue():
    return read('no_backup/foundation-native-diagnostics/queue.json')


def protected_check():
    ref = json.loads(args.protected_reference.read_text())
    rows = []
    for item in ref['files']:
        digest = shell('run-as', PROTECTED, 'sha256sum', item['path']).split()[0]
        rows.append(dict(path=item['path'], sha256=digest, unchanged=digest == item['sha256']))
    installation = shell('cmd', 'package', 'list', 'packages', '-U', PROTECTED)
    assert installation.endswith('uid:10144')
    assert len(rows) == 31 and all(r['unchanged'] for r in rows)
    return dict(referenceSha256=hashlib.sha256(args.protected_reference.read_bytes()).hexdigest(),
                installation=installation, files=rows, all31Unchanged=True, launched=False)


def launch(action):
    # Top-Activity reuse ignores a new onCreate action. Only stop this synthetic app.
    shell('am', 'force-stop', PACKAGE)
    shell('run-as', PACKAGE, 'rm', '-f', 'files/probe-result.json')
    result = shell('am', 'start', '-W', '-n', PACKAGE + '/.MainActivity', '--es', 'action', action)
    assert 'Error:' not in result


def snapshot_result():
    for _ in range(20):
        time.sleep(0.5)
        result = command('shell', 'run-as', PACKAGE, 'cat', 'files/probe-result.json', check=False)
        if result.returncode == 0:
            value = json.loads(result.stdout)
            assert 'private-probe-message' not in json.dumps(value)
            return value
    raise AssertionError('probe-snapshot-not-produced')


def snapshot():
    launch('snapshot')
    return snapshot_result()


def crash(action, reason):
    launch(action)
    recorded = queue()['history'][-1]
    for _ in range(60):
        if not shell('pidof', PACKAGE, check=False):
            break
        time.sleep(0.5)
    else:
        raise AssertionError('probe-did-not-terminate')
    info = shell('dumpsys', 'activity', 'exit-info', PACKAGE)
    assert ('pid=' + str(recorded['pid'])) in info and reason in info
    (args.out / ('device-final-' + action + '-os-exit-info.log')).write_text(info + '\n')
    value = snapshot()
    value['probeOnlyProcessTransition'] = dict(before=recorded['pid'],
        after=int(shell('pidof', PACKAGE)), originalContext=recorded['context'], osReason=reason)
    assert value['probeOnlyProcessTransition']['after'] != recorded['pid']
    return value


save('original-app-before-final-probe.json', protected_check())
installed = shell('pm', 'path', PACKAGE, check=False)
if installed:
    assert args.reset_probe, 'existing synthetic probe requires explicit --reset-probe'
    command('uninstall', PACKAGE)
command('install', str(args.apk.resolve()))
initial_installation = shell('cmd', 'package', 'list', 'packages', '-U', PACKAGE)
launch('hang')
hang = snapshot_result()
hangs = [r for r in hang['pending']['reports'] if r['diagnostic']['source'] == 'android-ui-watchdog']
assert hangs and hangs[-1]['diagnostic']['kind'] == 'app-hang'
assert any(f.get('fileName') == 'DiagnosticsProbe.kt' for f in hangs[-1]['diagnostic']['managedFrames'])
save('device-final-watchdog.json', hang)
java = crash('java', 'reason=4 (APP CRASH(EXCEPTION))')
java_reports = [r for r in java['pending']['reports'] if r['diagnostic']['source'] == 'android-java-exception']
assert java_reports[-1]['context']['buildId'] == 'probe.build.1'
assert queue()['history'][-1]['context']['buildId'] == 'probe.build.2'
save('device-final-java-uncaught.json', java)
native = crash('native', 'reason=5 (APP CRASH(NATIVE))')
reports = [r for r in native['pending']['reports'] if r['diagnostic']['source'] == 'android-exit-info']
assert reports[-1]['context']['buildId'] == 'probe.build.2'
assert queue()['history'][-1]['context']['buildId'] == 'probe.build.3'
assert any(f['assetId'] == 'libfoundation_diagnostics_probe.so' for f in reports[-1]['diagnostic']['frames'])
assert not any(f['assetId'].endswith('.apk') for f in reports[-1]['diagnostic']['frames'])
save('device-final-native-exit-info.json', native)
launch('ack')
acknowledged = snapshot_result()
acks = read('files/probe-acks.json')
assert acks and all(a == {'protocolVersion': 1, 'acknowledged': True} for a in acks)
assert acknowledged['pending']['reports'] == []
save('device-final-acks.json', acks)
restarted = snapshot()
assert restarted['pending']['reports'] == [], 'ACK must survive OS history replay and process restart'
save('device-final-ack-restart.json', restarted)
launch('hang')
assert snapshot_result()['pending']['reports']
launch('disabled-clear')
disabled = snapshot_result()
cleared = read('files/probe-clear.json')
assert cleared['protocolVersion'] == 1 and cleared['cleared'] >= 1
assert disabled['status']['enabled'] is False and disabled['pending']['reports'] == []
save('device-final-disabled-clear.json', dict(snapshot=disabled, clear=cleared))
final = snapshot()
assert final['pending']['reports'] == [], 'clear cutoff must prevent OS history reinsertion'
save('device-final-clear-restart.json', final)
# Capture only the synthetic probe UI and its foreground hierarchy.
(args.out / 'android-screenshot.png').write_bytes(command('exec-out', 'screencap', '-p', binary=True).stdout)
(args.out / 'android-dumpsys-activity-top.log').write_text(shell('dumpsys', 'activity', 'top') + '\n')
shell('am', 'force-stop', PACKAGE)
save('original-app-after-final-probe.json', protected_check())
save('device-final-summary.json', dict(status='passed', serial=args.serial,
    api=int(shell('getprop', 'ro.build.version.sdk')), abi=shell('getprop', 'ro.product.cpu.abi'),
    probeInstallation=initial_installation, apkSha256=hashlib.sha256(args.apk.read_bytes()).hexdigest(),
    originalAppLaunched=False, originalAppAll31SHAUnchanged=True,
    realJavaUncaught=True, originalExceptionHandlerTerminatedProcess=True,
    realUiHeartbeatHang=True, realNdkSigsegv=True, actualApplicationExitInfo=True,
    originalBuildAssociation=True, actualNativeFrames=len(reports[-1]['diagnostic']['frames']),
    apkContainerResolvedByOriginalTrustedBuildId=True, ackSurvivesRestart=True,
    disabledClear=True, clearSurvivesOsHistoryReplay=True, probeStopped=True))
print(json.dumps(dict(status='passed', actualNativeFrames=len(reports[-1]['diagnostic']['frames']), originalAppAll31SHAUnchanged=True)))
