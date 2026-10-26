// Execute the actual ArkTS class against real host directories and descriptors.
// tryLock/unlock and time are explicit ports; these tests do not exercise kernel flock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const sourcePath = path.resolve(__dirname, '../../../packages/foundation-native-files/harmony/src/main/ets/FoundationFiles.ets');
const policySource=fs.readFileSync(path.join(path.dirname(sourcePath),'FilesBuildPolicy.ets'),'utf8');
const allowDebugCleanup=new Function(stripTypeScriptTypes(policySource).replace(/^export /gm,'')+';return allowDebugCleanup;')();

function harness(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'harmony-files-lock-'));
  const events = [], live = new Map(), timers = [];
  const faults = { once: [], persistent: undefined, unlock: undefined, unlockByFd: new Map(), closeByFd: new Map() };
  let now = 1000;
  const error = code => Object.assign(new Error('Explicit host lock error port'), { code });
  const nativeFs = {
    OpenMode: { CREATE: fs.constants.O_CREAT, READ_WRITE: fs.constants.O_RDWR, NOFOLLOW: fs.constants.O_NOFOLLOW },
    lstatSync(p) {
      try { return fs.lstatSync(p); }
      catch (e) { if (e.code === 'ENOENT') throw error(13900002); throw e; }
    },
    mkdirSync: p => fs.mkdirSync(p),
    openSync(p, flags) {
      const file = {
        fd: fs.openSync(p, flags, 0o600),
        tryLock(exclusive) {
          assert.equal(exclusive, true);
          assert.ok(live.has(file.fd));
          events.push({ kind: 'tryLock', fd: file.fd });
          const code = faults.once.length ? faults.once.shift() : faults.persistent;
          if (code !== undefined) throw error(code);
        },
        unlock() {
          assert.ok(live.has(file.fd));
          events.push({ kind: 'unlock', fd: file.fd });
          if (faults.unlockByFd.has(file.fd)) throw faults.unlockByFd.get(file.fd);
          if (faults.unlock !== undefined) throw error(faults.unlock);
        },
      };
      live.set(file.fd, file); events.push({ kind: 'open', fd: file.fd }); return file;
    },
    closeSync(file) {
      assert.ok(live.has(file.fd), 'descriptor must be closed exactly once');
      events.push({ kind: 'closeAttempt', fd: file.fd });
      if (faults.closeByFd.has(file.fd)) throw faults.closeByFd.get(file.fd);
      fs.closeSync(file.fd); live.delete(file.fd); events.push({ kind: 'close', fd: file.fd });
    },
  };
  class UITurboModule { constructor(ctx) { this.ctx = ctx; } }
  class FoundationError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const source = fs.readFileSync(sourcePath, 'utf8').replace(/^import .*;\n/gm, '').replace('export class FoundationFiles', 'class FoundationFiles');
  const C = new Function('UITurboModule', 'fs', 'util', 'FoundationError', 'allowDebugCleanup', 'Date', 'setTimeout',
    stripTypeScriptTypes(source) + '\nreturn FoundationFiles;')(
      UITurboModule, nativeFs, { generateRandomUUID: () => crypto.randomUUID() }, FoundationError, allowDebugCleanup,
      { now: () => now }, (resolve, delay) => { timers.push({ resolve, delay }); });
  const files = new C({ uiAbilityContext: { filesDir: directory } });
  t.after(() => { for (const fd of live.keys()) fs.closeSync(fd); fs.rmSync(directory, { recursive: true, force: true }); });
  return {
    files, directory, faults, live, timers, events,
    count: kind => events.filter(e => e.kind === kind).length,
    tick() { const timer = timers.shift(); assert.ok(timer, 'actual source must schedule a retry'); now += timer.delay; timer.resolve(); },
  };
}
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));

for (const code of [13900010, 13900034]) {
  test(`actual FoundationFiles contention ${code} reaches zero and positive deadlines, closes its FD and returns E_TIMEOUT`, async t => {
    for (const timeout of [0, 50]) {
      const h = harness(t); h.faults.persistent = code;
      const pending = outcome(h.files.acquireModuleLock('deadline', timeout));
      if (h.timers.length) h.tick();
      const result = await pending;
      assert.equal(result.error?.code, 'E_TIMEOUT');
      assert.equal(h.count('tryLock'), timeout === 0 ? 1 : 2);
      assert.equal(h.count('open'), 1); assert.equal(h.count('close'), 1);
      assert.equal(h.count('unlock'), 0); assert.equal(h.live.size, 0); assert.equal(h.timers.length, 0);
    }
  });
  test(`actual FoundationFiles contention ${code} retries then acquires and keeps the FD until owner release`, async t => {
    const h = harness(t); h.faults.once.push(code, undefined);
    const pending = outcome(h.files.acquireModuleLock('later', 200));
    const slept = h.timers.length; if (slept) h.tick();
    const result = await pending;
    assert.equal(result.error, undefined); assert.equal(slept, 1);
    assert.equal(typeof result.value, 'string'); assert.ok(result.value.length > 0);
    assert.equal(h.count('tryLock'), 2); assert.equal(h.live.size, 1); assert.equal(h.count('close'), 0);
    await h.files.releaseModuleLock(result.value);
    assert.equal(h.count('unlock'), 1); assert.equal(h.count('close'), 1); assert.equal(h.live.size, 0);
    await assert.rejects(h.files.releaseModuleLock(result.value), e => e.code === 'E_OWNER');
    assert.equal(h.count('close'), 1);
  });
}

test('actual FoundationFiles other native errors are immediately E_FILE without retry and close the failed FD', async t => {
  for (const code of [13900004, 13900011, 401]) {
    const h = harness(t); h.faults.persistent = code;
    await assert.rejects(h.files.acquireModuleLock('other-error', 200), e => e.code === 'E_FILE');
    assert.equal(h.count('tryLock'), 1); assert.equal(h.timers.length, 0);
    assert.equal(h.count('close'), 1); assert.equal(h.count('unlock'), 0); assert.equal(h.live.size, 0);
  }
});

test('actual FoundationFiles disposal releases held locks and closes a pending waiter with E_DISPOSED', async t => {
  const h = harness(t); const held = await h.files.acquireModuleLock('held', 100);
  h.faults.persistent = 13900034;
  const pending = outcome(h.files.acquireModuleLock('waiter', 200));
  assert.equal(h.timers.length, 1); assert.equal(h.live.size, 2);
  h.files.__onDestroy__();
  assert.equal(h.count('unlock'), 1); assert.equal(h.live.size, 1);
  h.tick(); const result = await pending;
  assert.equal(result.error?.code, 'E_DISPOSED'); assert.equal(h.count('tryLock'), 2);
  assert.equal(h.count('close'), 2); assert.equal(h.live.size, 0); assert.equal(h.timers.length, 0);
  await assert.rejects(h.files.releaseModuleLock(held), e => e.code === 'E_OWNER');
});

test('actual FoundationFiles release closes its FD even when native unlock fails and removes ownership', async t => {
  const h = harness(t); const token = await h.files.acquireModuleLock('unlock-error', 0);
  h.faults.unlock = 13900004;
  await assert.rejects(h.files.releaseModuleLock(token), e => e.code === 13900004);
  assert.equal(h.count('unlock'), 1); assert.equal(h.count('close'), 1); assert.equal(h.live.size, 0);
  await assert.rejects(h.files.releaseModuleLock(token), e => e.code === 'E_OWNER');
  assert.equal(h.count('close'), 1);
});

test('actual FoundationFiles invalid lock names or timeout values cannot create a lock directory or descriptor', async t => {
  const h = harness(t);
  for (const [name, timeout] of [['../escape', 0], ['valid', -1], ['valid', 60001], ['valid', 0.5]])
    await assert.rejects(h.files.acquireModuleLock(name, timeout), e => e.code === 'E_INVALID_REQUEST');
  assert.deepEqual(fs.readdirSync(h.directory), []); assert.equal(h.count('open'), 0); assert.equal(h.timers.length, 0);
});


test('actual FoundationFiles disposal with first unlock failure still closes every held FD and never retries disposal', async t => {
  const h = harness(t); const first = await h.files.acquireModuleLock('dispose-first', 0);
  const second = await h.files.acquireModuleLock('dispose-second', 0);
  const [firstFd] = h.live.keys(); const original = Object.assign(new Error('Explicit first unlock failure'), { code: 13900004 });
  h.faults.unlockByFd.set(firstFd, original);
  assert.throws(() => h.files.__onDestroy__(), e => e === original);
  assert.equal(h.count('unlock'), 2); assert.equal(h.count('closeAttempt'), 2);
  assert.equal(h.count('close'), 2); assert.equal(h.live.size, 0);
  for (const token of [first, second]) await assert.rejects(h.files.releaseModuleLock(token), e => e.code === 'E_OWNER');
  const events = h.events.length; h.files.__onDestroy__(); assert.equal(h.events.length, events);
});

test('actual FoundationFiles disposal preserves the original unknown close error and still attempts later held FDs exactly once', async t => {
  const h = harness(t); const first = await h.files.acquireModuleLock('close-first', 0);
  const second = await h.files.acquireModuleLock('close-second', 0);
  const [firstFd, secondFd] = h.live.keys(); const original = Object.freeze({ explicitUnknownCloseFailure: true });
  h.faults.closeByFd.set(firstFd, original);
  h.faults.unlockByFd.set(secondFd, Object.assign(new Error('Later unlock failure'), { code: 13900004 }));
  assert.throws(() => h.files.__onDestroy__(), e => e === original);
  assert.equal(h.count('unlock'), 2); assert.equal(h.count('closeAttempt'), 2); assert.equal(h.count('close'), 1);
  // The failed close port leaves this real host FD open: only the later FD closed.
  assert.equal(h.live.has(firstFd), true); assert.equal(h.live.has(secondFd), false);
  assert.ok(fs.fstatSync(firstFd).isFile()); assert.throws(() => fs.fstatSync(secondFd), e => e.code === 'EBADF');
  for (const token of [first, second]) await assert.rejects(h.files.releaseModuleLock(token), e => e.code === 'E_OWNER');
  const events = h.events.length; h.files.__onDestroy__(); assert.equal(h.events.length, events);
});
