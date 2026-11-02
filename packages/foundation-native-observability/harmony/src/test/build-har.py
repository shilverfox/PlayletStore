#!/usr/bin/env python3
"""Compile only the independent HAR, without an App/device or private caches."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

SOURCE = Path(__file__).resolve().parents[2]
ROOT = SOURCE.parents[2]
CONTENTS = Path('/Applications/DevEco-Studio.app/Contents')


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    work, out = args.work.resolve(), args.out.resolve()
    work.mkdir(parents=True, exist_ok=False)
    out.mkdir(parents=True, exist_ok=False)

    def write(file, value):
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(value)

    def save(file, value):
        write(file, json.dumps(value, indent=2) + '\n')

    module = work / 'diagnostics'
    shutil.copytree(SOURCE, module, ignore=shutil.ignore_patterns('oh_modules', 'build', '.hvigor', 'src/test'))
    # Test sources are outside the production sourceSet; keep the compiler input minimal.
    shutil.rmtree(module / 'src/test', ignore_errors=True)
    project = work / 'project'
    project.mkdir()
    rnoh = ROOT / 'apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har'
    save(project / 'oh-package.json5', dict(name='native-diagnostics-har-builder', version='0.0.0',
        modelVersion='5.0.0', license='UNLICENSED',
        dependencies={'@rnoh/react-native-openharmony': 'file:' + str(rnoh)},
        overrides={'@rnoh/react-native-openharmony': 'file:' + str(rnoh)}))
    save(project / 'build-profile.json5', dict(app=dict(products=[dict(name='default',
        compatibleSdkVersion='5.0.0(12)', targetSdkVersion='6.1.1(24)', compileSdkVersion='6.1.1(24)',
        runtimeOS='HarmonyOS')], buildModeSet=[dict(name='release')], signingConfigs=[]),
        modules=[dict(name='foundation_native_observability', srcPath='../diagnostics',
        targets=[dict(name='default', applyToProducts=['default'])])]))
    save(project / 'hvigor/hvigor-config.json5', dict(modelVersion='5.0.0', dependencies={}))
    write(project / 'hvigorfile.ts', "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n")
    save(project / 'AppScope/app.json5', dict(app=dict(bundleName='org.foundation.diagnosticsharbuilder',
        vendor='consumer', versionCode=1, versionName='0.0.0', icon='$media:app_icon', label='$string:app_name')))
    save(project / 'AppScope/resources/base/element/string.json', dict(string=[dict(name='app_name', value='Diagnostics HAR builder')]))
    write(project / 'AppScope/resources/base/media/app_icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#345678"/></svg>')
    sources = [dict(file=str(p.relative_to(SOURCE)), sha256=sha(p), bytes=p.stat().st_size)
        for p in sorted(SOURCE.rglob('*')) if p.is_file() and not any(x in p.parts for x in ['oh_modules', 'build', '.hvigor'])]
    save(out / 'source-inputs.json', dict(files=sources, rnoh=dict(file=str(rnoh), sha256=sha(rnoh)),
        sdk=json.loads((CONTENTS / 'sdk/default/openharmony/ets/oh-uni-package.json').read_text()),
        plugin=json.loads((CONTENTS / 'tools/hvigor/hvigor-ohos-plugin/package.json').read_text())['version'],
        note='Raw source HAR compile only; not final npm/HAP/device acceptance'))
    env = dict(os.environ, DEVECO_SDK_HOME=str(CONTENTS / 'sdk'), JAVA_HOME=str(CONTENTS / 'jbr/Contents/Home'),
        NODE_HOME=str(CONTENTS / 'tools/node'), RNOH_C_API_ARCH='1')
    env['PATH'] = env['JAVA_HOME'] + '/bin:' + env['NODE_HOME'] + '/bin:' + str(CONTENTS / 'tools/ohpm/bin') + ':' + env['PATH']
    commands = []
    for name, argv in [('ohpm', [str(CONTENTS / 'tools/ohpm/bin/ohpm'), 'install']),
        ('har', [str(CONTENTS / 'tools/node/bin/node'), str(CONTENTS / 'tools/hvigor/bin/hvigorw.js'),
        '--mode', 'module', '-p', 'product=default', '-p', 'module=foundation_native_observability@default',
        '-p', 'buildMode=release', 'assembleHar', '--no-daemon', '--no-parallel', '--optimization-strategy', 'memory'])]:
        started = time.time()
        result = subprocess.run(argv, cwd=project, env=env, capture_output=True, text=True)
        write(out / (name + '.log'), result.stdout + '\nSTDERR:\n' + result.stderr)
        commands.append(dict(name=name, argv=argv, exitCode=result.returncode, seconds=time.time()-started))
        save(out / 'commands.json', commands)
        print(name, 'exit', result.returncode, flush=True)
        if result.returncode:
            print(result.stdout[-14000:] + result.stderr[-4000:])
            raise SystemExit(result.returncode)
    har = module / 'build/default/outputs/default/foundation_native_observability.har'
    target = out / 'foundation-native-observability.har'
    with target.open('xb') as dest:
        dest.write(har.read_bytes())
    save(out / 'verification.json', dict(status='PASS_ACTUAL_INDEPENDENT_HAR_COMPILE',
        artifact=dict(file=str(target), bytes=target.stat().st_size, sha256=sha(target)),
        sourceInputsSHA256=sha(out / 'source-inputs.json'), notPerformed=['HAP build', 'device run', 'OS event capture'],
        work=str(work), sharedCaches=True))
    print('HAR', sha(target), flush=True)


if __name__ == '__main__':
    main()
