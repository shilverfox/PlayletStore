import json,pathlib,zipfile,sys
app=pathlib.Path(__file__).resolve().parents[1]
config=json.loads((app/'harmony/entry/src/main/resources/base/profile/foundation_backup.json').read_text())
assert config=={'allowToBackupRestore':False,'fullBackupOnly':True}
manifest=(app/'harmony/entry/src/main/module.json5').read_text()
assert '"type":"backup"' in manifest and '"exported":false' in manifest and '$profile:foundation_backup' in manifest
hap=pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else app/'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'
with zipfile.ZipFile(hap) as archive:
 matches=[name for name in archive.namelist() if name.endswith('/foundation_backup.json')]
 assert len(matches)==1,matches
 assert json.loads(archive.read(matches[0]))==config
 metadata=json.loads(archive.read('module.json'))
 extension=next(item for item in metadata['module']['extensionAbilities'] if item['name']=='FoundationBackup')
 assert extension['type']=='backup' and extension['exported'] is False
 assert extension['srcEntry']=='./ets/backup/FoundationBackup.ets'
 binding=next(item for item in extension['metadata'] if item['name']=='ohos.extension.backup')
 assert binding['resource']=='$profile:foundation_backup' and isinstance(binding['resourceId'],int) and binding['resourceId']>0
print('PASS actual HAP disabled backup/restore profile and non-exported BackupExtension; no device execution claim')
