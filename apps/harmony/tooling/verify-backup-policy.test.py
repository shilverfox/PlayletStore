import copy
import importlib.util
import json
import pathlib
import tempfile
import unittest
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('backup_policy', HERE / 'verify-backup-policy.py')
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)


class BackupPolicyTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory(prefix='foundation-backup-policy-')
        self.addCleanup(self.work.cleanup)
        self.app = pathlib.Path(self.work.name)
        self.source = json.loads((policy.APP / 'harmony/entry/src/main/module.json5').read_text())
        self.compiled = copy.deepcopy(self.source)
        self.compiled['module']['extensionAbilities'][0]['metadata'][0]['resourceId'] = 16777275
        self.config = {'allowToBackupRestore': False, 'fullBackupOnly': True}

    def run_fixture(self, indent=2, packaged=None):
        directory = self.app / 'harmony/entry/src/main'
        profiles = directory / 'resources/base/profile'
        profiles.mkdir(parents=True, exist_ok=True)
        (directory / 'module.json5').write_text(json.dumps(self.source, indent=indent))
        (profiles / 'foundation_backup.json').write_text(json.dumps(self.config))
        hap = self.app / 'fixture.hap'
        with zipfile.ZipFile(hap, 'w') as archive:
            archive.writestr('module.json', json.dumps(self.compiled))
            archive.writestr('resources/base/profile/foundation_backup.json', json.dumps(self.config if packaged is None else packaged))
        policy.verify(hap, self.app)

    def test_existing_source_manifest_accepts_pretty_and_compact_json(self):
        self.run_fixture(indent=2)
        self.run_fixture(indent=None)

    def test_exported_source_is_rejected_despite_correct_compiled_metadata(self):
        self.source['module']['extensionAbilities'][0]['exported'] = True
        with self.assertRaisesRegex(ValueError, 'non-exported'):
            self.run_fixture()

    def test_compiled_resource_binding_change_is_rejected(self):
        self.compiled['module']['extensionAbilities'][0]['metadata'][0]['resource'] = '$profile:other'
        with self.assertRaisesRegex(ValueError, 'Unexpected backup resource'):
            self.run_fixture()

    def test_compiled_resource_id_must_be_positive_integer(self):
        for value in [None, 0, -1, True, '16777275']:
            with self.subTest(value=value):
                self.compiled['module']['extensionAbilities'][0]['metadata'][0]['resourceId'] = value
                with self.assertRaisesRegex(ValueError, 'resourceId'):
                    self.run_fixture()

    def test_duplicate_extension_is_rejected(self):
        self.compiled['module']['extensionAbilities'].append(copy.deepcopy(self.compiled['module']['extensionAbilities'][0]))
        with self.assertRaisesRegex(ValueError, 'one FoundationBackup'):
            self.run_fixture()

    def test_enabled_backup_is_rejected(self):
        self.config['allowToBackupRestore'] = True
        with self.assertRaisesRegex(ValueError, 'must be disabled'):
            self.run_fixture()

    def test_packaged_numeric_boolean_substitutes_are_rejected(self):
        for key, value in [('allowToBackupRestore', 0), ('fullBackupOnly', 1)]:
            with self.subTest(key=key):
                packaged = {**self.config, key: value}
                with self.assertRaisesRegex(ValueError, 'Packaged backup profile'):
                    self.run_fixture(packaged=packaged)


if __name__ == '__main__':
    unittest.main(verbosity=2)
