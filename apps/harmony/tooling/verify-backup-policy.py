import json
import pathlib
import sys
import zipfile

APP = pathlib.Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def backup_extension(manifest, compiled=False):
    extensions = [item for item in manifest['module']['extensionAbilities']
                  if item['name'] == 'FoundationBackup']
    require(len(extensions) == 1, 'Expected one FoundationBackup extension')
    extension = extensions[0]
    require(extension['type'] == 'backup' and extension['exported'] is False,
            'Backup extension must be non-exported and type backup')
    require(extension['srcEntry'] == './ets/backup/FoundationBackup.ets',
            'Unexpected backup implementation')
    bindings = [item for item in extension['metadata']
                if item['name'] == 'ohos.extension.backup']
    require(len(bindings) == 1, 'Expected one backup resource binding')
    binding = bindings[0]
    require(binding['resource'] == '$profile:foundation_backup',
            'Unexpected backup resource')
    if compiled:
        require(type(binding.get('resourceId')) is int and binding['resourceId'] > 0,
                'Compiled backup resourceId missing or invalid')


def verify(hap, app=APP):
    config = json.loads((app / 'harmony/entry/src/main/resources/base/profile/foundation_backup.json').read_text())
    require(set(config) == {'allowToBackupRestore', 'fullBackupOnly'}
            and config['allowToBackupRestore'] is False
            and config['fullBackupOnly'] is True, 'Backup/restore must be disabled')
    # The repository source manifest uses the JSON subset of JSON5.
    source = json.loads((app / 'harmony/entry/src/main/module.json5').read_text())
    backup_extension(source)
    with zipfile.ZipFile(hap) as archive:
        matches = [name for name in archive.namelist()
                   if name.endswith('/foundation_backup.json')]
        require(len(matches) == 1, 'Expected one packaged backup profile')
        packaged = json.loads(archive.read(matches[0]))
        require(packaged == config and all(type(packaged[key]) is bool for key in config),
                'Packaged backup profile differs from source')
        backup_extension(json.loads(archive.read('module.json')), compiled=True)


if __name__ == '__main__':
    product = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else APP / 'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'
    verify(product)
    print('PASS actual HAP disabled backup/restore profile and non-exported BackupExtension; no device execution claim')
