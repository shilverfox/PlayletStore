const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PermissionProvider } = require('../../../packages/foundation-permissions/src/index.ts');

function fixture() {
  const events = [];
  let finish;
  const nativePermissions = {
    getStatus: async (input) => {
      events.push(['status', input]);
      return { permission: 'camera', status: 'unavailable', canRequest: false };
    },
    request: (input) => {
      events.push(['request', { ...input }]);
      return new Promise((resolve) => { finish = resolve; });
    },
    cancel: async (input) => { events.push(['cancel', { ...input }]); return true; },
    openSettings: async () => { events.push(['settings']); return { opened: true }; },
  };
  class LifecycleCoordinator {
    subscribe() { return () => events.push(['unsubscribe']); }
    start() { events.push(['start']); return Promise.resolve(); }
    dispose() { events.push(['lifecycle-dispose']); }
  }
  const registry = { getEnforcing(name) {
    events.push(['lookup', name]);
    return name === 'FoundationPermissions' ? nativePermissions : {};
  } };
  const source = fs.readFileSync(path.join(__dirname, '../HostServices.js'), 'utf8')
    .replace(/^import .*;\n/gm, '').replace('export function', 'function');
  const create = new Function('NativeEventEmitter', 'TurboModuleRegistry',
    'LifecycleCoordinator', 'createAppInfoProvider', 'PermissionProvider',
    source + '\nreturn createHarmonyHostServices;')(
      class {}, registry, LifecycleCoordinator, () => ({}), PermissionProvider,
    );
  return { events, create, complete: () => finish({ permission: 'camera', status: 'granted', canRequest: false }) };
}

test('actual Harmony JS host exposes the public permission provider without requesting UI on start', async () => {
  const f = fixture();
  const services = f.create({}, () => {});
  assert(services.permissions instanceof PermissionProvider);
  await services.start();
  assert.equal(f.events.filter(([kind]) => ['status', 'request', 'settings'].includes(kind)).length, 0);
  assert.equal((await services.permissions.getStatus()).status, 'unavailable');
  assert.deepEqual(f.events.find(([kind]) => kind === 'status')[1], { protocolVersion: 1, permission: 'camera' });
  services.dispose();
});

test('actual Harmony JS host disposal cancels the owned logical wait and suppresses late success', async () => {
  const f = fixture();
  const services = f.create({}, () => {});
  const owner = { requestId: 'one', moduleId: 'module', sessionId: 'realm' };
  const pending = services.permissions.request({ ...owner, protocolVersion: 1, permission: 'camera', scene: 'qr-scan' });
  await Promise.resolve();
  const rejected = assert.rejects(pending, /E_DISPOSED/);
  services.dispose();
  await rejected;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.events.find(([kind]) => kind === 'cancel')[1], { ...owner, protocolVersion: 1, permission: 'camera', scene: 'qr-scan' });
  f.complete();
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(services.permissions.getStatus(), /E_DISPOSED/);
  assert.equal(f.events.filter(([kind]) => kind === 'lifecycle-dispose').length, 1);
});
