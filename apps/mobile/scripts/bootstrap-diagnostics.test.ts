import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapFailureDiagnostic } from '../src/foundation/bootstrap-diagnostics.ts';

test('bootstrap failure reports exact failing task and public code without serializing native error data', () => {
  const report = bootstrapFailureDiagnostic({
    status: 'blocked',
    tasks: {
      'application-info': {
        status: 'failed',
        error: Object.assign(
          new Error('https://secret.example/?token=private'),
          { code: 'native-unavailable', cause: { accessToken: 'private' } },
        ),
      },
      'host-session': { status: 'skipped' },
      'unknown-private-task': { status: 'failed', error: { code: 'E_SECRET' } },
    },
  });
  assert.deepEqual(report.tasks, [
    {
      taskId: 'application-info',
      status: 'failed',
      code: 'native-unavailable',
    },
    { taskId: 'host-session', status: 'skipped', code: 'unavailable' },
  ]);
  assert(!JSON.stringify(report).includes('private'));
  assert(Object.isFrozen(report.tasks));
});
test('arbitrary code or message cannot be reported as a native status', () => {
  const report = bootstrapFailureDiagnostic({
    status: 'blocked',
    tasks: {
      'native-health-check': {
        status: 'failed',
        error: { code: 'Bearer private', message: 'E_STALE_FENCE' },
      },
      'host-session': { status: 'failed', error: { code: 'E_STALE_FENCE' } },
    },
  });
  assert.equal(report.tasks[0].code, 'unavailable');
  assert.equal(report.tasks[1].code, 'E_STALE_FENCE');
});
