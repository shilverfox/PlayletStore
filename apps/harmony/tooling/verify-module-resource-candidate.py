"""Actual candidate HAP/artifact inputs, without claiming device execution."""
import hashlib
import json
import pathlib
import sys
import zipfile

app = pathlib.Path(__file__).resolve().parents[1]
root = app.parents[1]
candidate = pathlib.Path(sys.argv[1]).resolve()
manifest = json.loads((candidate / 'signed-artifact.json').read_text())['manifest']
baseline = json.loads((candidate / 'runtime-baseline.json').read_text())
artifact = candidate / 'public/harmony/demo_harmony'
sha = lambda value: hashlib.sha256(value).hexdigest()
records = {item['path']: item for item in manifest['files']}
resources = {
    'resources/foundation-sample.png': app / 'modules/assets/foundation-sample.png',
    'resources/StintUltraCondensed-Regular.ttf': app / 'harmony/entry/src/main/resources/rawfile/fonts/StintUltraCondensed-Regular.ttf',
    'resources/StintUltraCondensed-OFL.txt': app / 'harmony/entry/src/main/resources/rawfile/fonts/StintUltraCondensed-OFL.txt',
}
for name, source in resources.items():
    value = (artifact / name).read_bytes()
    assert value == source.read_bytes(), name
    assert records[name]['sha256'] == sha(value) and records[name]['size'] == len(value), name
assert len(records) == 6, 'expected three executable files plus image/font/license'
inputs = {item['path']: item['sha256'] for group in baseline['evidence']['inputs'].values() for item in group}
required = [
    'apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyBundlePlan.ets',
    'apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyModuleResources.ets',
    'apps/harmony/harmony/entry/src/main/ets/foundation/FoundationBundleRuntime.ets',
    'apps/harmony/harmony/entry/src/main/cpp/FoundationPackage.h',
    'apps/harmony/harmony/entry/src/main/js/HarmonyAdapters.ts',
    'apps/harmony/harmony/entry/src/main/js/HarmonyModuleResources.ts',
    'apps/harmony/modules/DebugControllerHost.js',
    'apps/harmony/modules/base.js',
]
for name in required:
    assert inputs.get(name) == sha((root / name).read_bytes()), name
for name in ['modules/LocalModuleResourceSample.js', 'modules/a.js', 'modules/b.js']:
    evidence = next(item for item in baseline['evidence']['baseSources'] if item['path'] == name) if name == 'modules/LocalModuleResourceSample.js' else None
    if evidence:
        assert evidence['sha256'] == sha((app / name).read_bytes())
with zipfile.ZipFile(candidate / 'internal-unsigned.hap') as archive:
    abc = archive.read('ets/modules.abc')
    for marker in [b'resolveResource', b'getResourceCapabilities', b'moduleFontFamily', b'registerFont']:
        assert marker in abc, marker
    for abi in ['arm64-v8a', 'x86_64']:
        library = archive.read('libs/' + abi + '/librnoh_app.so')
        assert b'resolveResource' in library and b'getResourceCapabilities' in library, abi
    assert archive.read('resources/rawfile/harmony-host-config.json') == (candidate / 'host-config.internal.json').read_bytes()
    for name in ['base', 'a', 'b']:
        assert archive.read('resources/rawfile/modules/' + name + '.bundle.js') == (artifact / (name + '.bundle.js')).read_bytes()
    assert b'E_RESOURCE_PROTOCOL' in (artifact / 'base.bundle.js').read_bytes()
    assert b'Waiting for verified local module resource' in (artifact / 'base.bundle.js').read_bytes()
assert json.loads((app / 'modules/host-config.json').read_text())['enabled'] is False
assert (app / 'harmony/entry/src/main/ets/foundation/InternalBuild.ets').read_text().strip() == 'export const FOUNDATION_INTERNAL_HOST: boolean = false;'
print(json.dumps({'scope': 'actual-candidate-artifact-native-and-caller-byte-inputs',
                  'deviceRun': False, 'nativeDecodeOrFontPixelsAccepted': False,
                  'artifactId': manifest['artifactId'], 'signedFiles': len(records),
                  'signedResourceHashes': {name: records[name]['sha256'] for name in resources},
                  'currentInputsMatched': required, 'abis': ['arm64-v8a', 'x86_64'],
                  'compiledBridgeMarkers': True, 'exactHapTrustAndJs': True,
                  'defaultConfigDisabled': True}, indent=2))
