import test from 'node:test';
import assert from 'node:assert/strict';
import { selectControlRuntimeId } from '../src/foundation/control-runtime-identity.ts';

test('Source3 control uses the installed descriptor without embedding its own future hash', () => {
  for (const platform of ['android', 'ios'] as const) {
    const runtimeId = `${platform}:sha256:${'a'.repeat(64)}`;
    assert.equal(
      selectControlRuntimeId({ platform, runtimeId, installedRuntime: true }),
      runtimeId,
    );
    assert.equal(
      selectControlRuntimeId({
        platform,
        runtimeId,
        installedRuntime: true,
        runtimeIds: { android: 'old-fixture', ios: 'old-fixture' },
      }),
      runtimeId,
    );
    assert.throws(
      () =>
        selectControlRuntimeId({
          platform,
          runtimeId: 'fixture-runtime',
          installedRuntime: true,
        }),
      /installed-runtime-required/,
    );
    const other = platform === 'android' ? 'ios' : 'android';
    assert.throws(
      () =>
        selectControlRuntimeId({
          platform,
          runtimeId: `${other}:sha256:${'a'.repeat(64)}`,
          installedRuntime: true,
        }),
      /installed-runtime-required/,
    );
  }
});
test('Source2 control retains explicit matching fixture selection and refuses missing or changed identities', () => {
  const runtimeIds = { android: 'old-android', ios: 'old-ios' };
  assert.equal(
    selectControlRuntimeId({
      platform: 'android',
      runtimeId: 'old-android',
      runtimeIds,
    }),
    'old-android',
  );
  assert.throws(
    () =>
      selectControlRuntimeId({
        platform: 'android',
        runtimeId: 'new-android',
        runtimeIds,
      }),
    /runtime-mismatch/,
  );
  assert.throws(
    () =>
      selectControlRuntimeId({ platform: 'android', runtimeId: 'old-android' }),
    /runtime-mismatch/,
  );
});
