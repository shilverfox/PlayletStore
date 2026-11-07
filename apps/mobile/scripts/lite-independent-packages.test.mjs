import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const application = fs.readFileSync(
  path.join(
    root,
    'apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt',
  ),
  'utf8',
);
for (const [name, directory] of [
  [
    'Security',
    'packages/foundation-native-security/android/src/main/java/org/foundation/security',
  ],
  [
    'Connectivity',
    'packages/foundation-connectivity/android/src/main/java/org/foundation/connectivity',
  ],
  [
    'AppStore',
    'packages/foundation-native-app-store/android/src/main/java/org/foundation/appstore',
  ],
]) {
  test(`Lite and V3 both register the actual Session-independent ${name} package once`, () => {
    const registration = `add(Foundation${name}Package())`;
    const line = application
      .split('\n')
      .filter((line) => line.includes(registration));
    assert.equal(line.length, 1);
    assert.equal(line[0].trim(), registration);
    const files = fs
      .readdirSync(path.join(root, directory), { recursive: true })
      .filter((file) => file.endsWith('.kt'));
    assert.ok(files.length);
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, directory, file), 'utf8');
      // Security may use shared storage primitives and reserve the Session namespace.
      // It must not acquire Session/Boot or start a V3 resource lifecycle.
      assert.doesNotMatch(
        source,
        /org\.foundation\.(?:session|boot)\b|\b(?:ResourceSessionAuthorityV3|FoundationSessionHost|FoundationStorageLegacyBarrierV3)\b/,
        file,
      );
    }
  });
}
