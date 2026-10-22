"""Check frozen input identities and compiled manifest, never device behavior."""
import hashlib
import json
import pathlib
import sys
import zipfile

app = pathlib.Path(__file__).resolve().parents[1]
root = app.parents[1]
fixture = pathlib.Path(sys.argv[1]).resolve()
baseline = json.loads((fixture / 'runtime-baseline.json').read_text())
inputs = baseline['evidence']['inputs']
native = {item['path']: item['sha256'] for item in inputs['nativeDependencies']}
shared = {item['path']: item['sha256'] for item in inputs['sharedDependencies']}
required_native = [
    'apps/harmony/harmony/entry/src/main/ets/foundation/' + item
    for item in ['FoundationAppStore.ets', 'FoundationAppStoreTargets.ets',
                 'FoundationPermissions.ets', 'FoundationImage.ets',
                 'FoundationConnectivity.ets', 'FoundationPackage.ets']
] + [
    'apps/harmony/harmony/entry/src/main/cpp/FoundationPackage.h',
    'apps/harmony/harmony/entry/src/main/module.json5',
    'apps/harmony/harmony/entry/src/main/ets/backup/FoundationBackup.ets',
    'apps/harmony/harmony/entry/src/main/resources/base/profile/foundation_backup.json',
]
for name in required_native:
    assert native.get(name) == hashlib.sha256((root / name).read_bytes()).hexdigest(), name
required_sdk = ['foundation-image', 'foundation-permissions', 'foundation-app-upgrade',
                'foundation-connectivity', 'foundation-session']
actual_sdk = sorted(item.name for item in (root / 'packages').iterdir()
                    if item.name.startswith('foundation-') and (item / 'src').is_dir())
sdk_counts = {}
for package in actual_sdk:
    prefix = 'packages/' + package + '/src/'
    matched = [name for name in shared if name.startswith(prefix)]
    assert matched, package
    for name in matched:
        assert shared[name] == hashlib.sha256((root / name).read_bytes()).hexdigest(), name
    sdk_counts[package] = len(matched)
for package in required_sdk:
    assert package in sdk_counts, package
frozen_sdk = {name.split('/')[1] for name in shared if name.startswith('packages/foundation-')}
assert frozen_sdk == set(actual_sdk), 'SDK package inventory changed'
with zipfile.ZipFile(fixture / 'internal-unsigned.hap') as archive:
    metadata = json.loads(archive.read('module.json'))['module']
    permissions = {item['name']: item for item in metadata['requestPermissions']}
    for name in ['ohos.permission.CAMERA', 'ohos.permission.INTERNET', 'ohos.permission.GET_NETWORK_INFO']:
        assert name in permissions, name
    camera = permissions['ohos.permission.CAMERA']
    assert set(camera['usedScene']['abilities']) == {'EntryAbility', 'ModulesAbility'}
    assert camera['usedScene']['when'] == 'inuse'
    extensions = [item for item in metadata['extensionAbilities'] if item['name'] == 'FoundationBackup']
    assert len(extensions) == 1 and extensions[0]['exported'] is False
assert json.loads((app / 'modules/host-config.json').read_text())['enabled'] is False
print(json.dumps({'checkedCurrentNativeInputs': required_native, 'checkedCurrentSdkSources': sdk_counts,
                  'compiledPermissions': sorted(permissions), 'compiledCameraScenes': sorted(camera['usedScene']['abilities']),
                  'defaultConfigDisabled': True, 'deviceGate': False}, indent=2))
