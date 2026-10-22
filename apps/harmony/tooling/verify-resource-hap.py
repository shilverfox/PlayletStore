#!/usr/bin/env python3
"""Inspect actual unsigned HAP resources; never asserts font pixels/device use."""
from pathlib import Path
import hashlib, json, subprocess, zipfile

root = Path(__file__).resolve().parents[1]
hap = root / 'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'
raw = root / 'harmony/entry/src/main/resources/rawfile'
paths = json.loads(subprocess.check_output(['node', str(root / 'tooling/resource-paths.cjs')], text=True))
sha = lambda data: hashlib.sha256(data).hexdigest()
report = {'scope': 'actual-unsigned-hap-resource-and-consumer-inputs', 'artifact': str(hap.relative_to(root)),
          'bytes': hap.stat().st_size, 'sha256': sha(hap.read_bytes()), 'signed': False,
          'deviceRun': False, 'fontPixelsOrNativeImageLoadAccepted': False, 'resolver': paths, 'resources': {}}
with zipfile.ZipFile(hap) as z:
    names = z.namelist()
    assert len(names) == len(set(names)), 'duplicate HAP members'
    assert not any('/.module-build/' in name or '/asset-stage-' in name or '/asset-commit-' in name for name in names), 'build-only asset staging leaked into HAP'
    report['buildOnlyAssetTemporaryMembersAbsent'] = True
    for source, member in [
        (raw / 'fonts/StintUltraCondensed-Regular.ttf', 'resources/rawfile/fonts/StintUltraCondensed-Regular.ttf'),
        (raw / 'fonts/StintUltraCondensed-OFL.txt', 'resources/rawfile/fonts/StintUltraCondensed-OFL.txt')]:
        actual = z.read(member)
        assert actual == source.read_bytes(), 'font/OFL packaged bytes differ'
        report['resources'][member] = {'bytes': len(actual), 'sha256': sha(actual)}
    for record in paths['records']:
        member = record['hapMember']
        actual = z.read(member)
        assert actual == (root / 'modules/assets/foundation-sample.png').read_bytes(), 'resolved PNG packaged bytes differ'
        assert actual == (root / 'harmony/entry/src/main' / member).read_bytes()
        report['resources'][member] = {'bytes': len(actual), 'sha256': sha(actual)}
    pngs = [name for name in names if name.endswith('/foundation-sample.png')]
    assert pngs == [paths['records'][0]['hapMember']], 'stale/alternate sample PNG path masks packaging errors'
    for relative in ['bundle.harmony.js', 'modules/base.bundle.js', 'modules/a.bundle.js', 'modules/b.bundle.js']:
        member = 'resources/rawfile/' + relative
        actual = z.read(member)
        assert actual == (raw / relative).read_bytes(), 'packaged bundle differs from actual verified source: ' + relative
        report['resources'][member] = {'bytes': len(actual), 'sha256': sha(actual)}
    host_config = z.read('resources/rawfile/harmony-host-config.json')
    assert host_config == (root / 'modules/host-config.json').read_bytes(), 'packaged host config differs'
    assert json.loads(host_config)['enabled'] is False, 'diagnostic resource slice must preserve disabled host config'
    report['resources']['resources/rawfile/harmony-host-config.json'] = {'bytes': len(host_config), 'sha256': sha(host_config)}
    abc = [name for name in names if name.endswith('/modules.abc')]
    assert len(abc) == 1, 'compiled ArkTS ABC required'
    data = z.read(abc[0])
    for marker in [b'getDiagnosticFontResources', b'StintUltraCondensed-Regular', b'fonts/StintUltraCondensed-Regular.ttf']:
        assert marker in data, 'actual compiled instance-font registration marker absent: ' + str(marker)
    report['compiledArkTs'] = {'member': abc[0], 'bytes': len(data), 'sha256': sha(data),
                              'instanceRegistrationMarkersPresent': True}
    for abi in ['arm64-v8a', 'x86_64']:
        for lib in ['librnoh_app.so', 'libreactnative.so', 'libhermesvm.so']:
            assert 'libs/' + abi + '/' + lib in names, 'required ABI library absent'
    report['abis'] = ['arm64-v8a', 'x86_64']
assert json.loads((root / 'modules/host-config.json').read_text())['enabled'] is False
assert (root / 'harmony/entry/src/main/ets/foundation/InternalBuild.ets').read_text().strip() == 'export const FOUNDATION_INTERNAL_HOST: boolean = false;'
report['defaultDebugHostEnabled'] = False
print(json.dumps(report, indent=2))
