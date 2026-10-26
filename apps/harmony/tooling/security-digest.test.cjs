// Actual ArkTS class, explicit host Md/UTF8 ports. Not SDK/device crypto evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const sourcePath = path.resolve(__dirname,'../../../packages/foundation-native-security/harmony/src/main/ets/FoundationSecurity.ets');
const LIMIT = 1048576;
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ABC_SHA = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const expected = text => nodeCrypto.createHash('sha256').update(text, 'utf8').digest('hex');
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
function harness(options = {}) {
  const events = [];
  let contexts = 0;
  class UITurboModule { constructor(ctx) { this.ctx = ctx; } }
  class FoundationError extends Error { constructor(code, message) { super(message); this.code = code; } }
  class Encoder {
    encodeInto(payload) {
      events.push({ kind: 'encode' });
      if (payload.length === 0 && options.emptyCodecUnavailable) return undefined;
      if (payload.length === 0 && options.emptyEncodeError) throw options.emptyEncodeError;
      if (options.encodeError) throw options.encodeError;
      return new TextEncoder().encode(payload);
    }
  }
  const crypto = {
    createMd(algorithm) {
      events.push({ kind: 'create', algorithm });
      assert.equal(algorithm, 'SHA256');
      if (options.createError) throw options.createError;
      const id = ++contexts, hash = nodeCrypto.createHash('sha256');
      return {
        async update({ data }) {
          assert.ok(data instanceof Uint8Array);
          events.push({ kind: 'update', id, bytes: data.length });
          // Explicit native-empty-update rejection port, not a vendor error claim.
          if (data.length === 0) throw Object.assign(new Error('Synthetic host empty update rejected'), { code: 17630001 });
          if (options.updateError) throw options.updateError;
          if (options.updateWait) await options.updateWait;
          hash.update(data);
        },
        async digest() {
          events.push({ kind: 'digest', id });
          if (options.digestError) throw options.digestError;
          return { data: new Uint8Array(hash.digest()) };
        },
      };
    },
  };
  const unused = class { constructor() { throw Error('Unrelated native dependency must not run'); } };
  const raw = fs.readFileSync(sourcePath, 'utf8').replace(/^import .*;\n/gm, '').replace('export class FoundationSecurity', 'class FoundationSecurity');
  const Actual = new Function('UITurboModule', 'crypto', 'util', 'FoundationError', 'HuksStateSeal', 'HuksCredentialStore', 'FoundationFiles',
    'const defaultSecurityErrorFactory=(code,message)=>new FoundationError(code,message);\n'+stripTypeScriptTypes(raw) + '\nreturn FoundationSecurity;')(
      UITurboModule, crypto, { TextEncoder: Encoder }, FoundationError, unused, unused, unused);
  return { security: new Actual({}), events, options, count: kind => events.filter(e => e.kind === kind).length };
}
function completed(h, updateBytes) {
  assert.equal(h.count('create'), 1); assert.equal(h.count('digest'), 1);
  assert.equal(h.count('update'), updateBytes === 0 ? 0 : 1);
  if (updateBytes > 0) assert.equal(h.events.find(e => e.kind === 'update').bytes, updateBytes);
  assert.deepEqual(h.events.map(e => e.kind), updateBytes === 0 ? ['create', 'digest'] : ['encode', 'create', 'update', 'digest']);
}
async function hashCheck(payload, digest = expected(payload)) {
  const h = harness(); const result = await h.security.sha256(payload);
  assert.equal(result, digest); assert.match(result, /^[a-f0-9]{64}$/);
  completed(h, Buffer.byteLength(payload, 'utf8')); return h;
}
test('HOST actual Security empty SHA256 skips rejected empty update but always finalizes the fresh digest', async () => {
  await hashCheck('', EMPTY_SHA);
});
test('HOST actual Security abc matches full standard digest and orders update before digest', async () => {
  await hashCheck('abc', ABC_SHA);
});
test('HOST actual Security hashes complete CJK emoji and combining Unicode UTF8 bytes', async () => {
  await hashCheck('界面🙂e\u0301');
});
test('HOST actual Security includes embedded, leading and trailing NUL rather than truncating strings', async () => {
  const value = '\0abc\0中\0'; await hashCheck(value); assert.notEqual(expected(value), ABC_SHA);
});
test('HOST actual Security permits exact 1MiB ASCII byte boundary', async () => {
  await hashCheck('x'.repeat(LIMIT));
});
test('HOST actual Security permits exact 1MiB mixed multibyte UTF8 byte boundary', async () => {
  const value = '界'.repeat(349525) + 'x'; assert.equal(Buffer.byteLength(value), LIMIT); await hashCheck(value);
});
for (const [label, value] of [
  ['ASCII one byte over', 'x'.repeat(LIMIT + 1)],
  ['multibyte over despite short JS length', '界'.repeat(349526)],
  ['mixed UTF8 exactly one byte over', '界'.repeat(349525) + 'xx'],
]) test(`HOST actual Security ${label} refuses before Md creation/update/digest`, async () => {
  const h = harness(); assert.ok(Buffer.byteLength(value) > LIMIT);
  await assert.rejects(h.security.sha256(value), e => e.code === 'E_SECURITY');
  assert.deepEqual(h.events.map(e => e.kind), ['encode']);
});
test('HOST actual Security preserves createMd failure without pretending a digest exists', async () => {
  const error = Object.assign(new Error('Synthetic create failure'), { code: 17620001 });
  const h = harness({ createError: error }); await assert.rejects(h.security.sha256('abc'), e => e === error);
  assert.equal(h.count('update'), 0); assert.equal(h.count('digest'), 0);
});
test('HOST actual Security preserves nonempty update rejection and never finalizes the failed update', async () => {
  const error = Object.assign(new Error('Synthetic update failure'), { code: 17630001 });
  const h = harness({ updateError: error }); await assert.rejects(h.security.sha256('abc'), e => e === error);
  assert.equal(h.count('update'), 1); assert.equal(h.count('digest'), 0);
});
test('HOST actual Security empty digest failure propagates unchanged after zero update calls', async () => {
  const error = Object.assign(new Error('Synthetic empty digest failure'), { code: 17630001 });
  const h = harness({ digestError: error }); await assert.rejects(h.security.sha256(''), e => e === error);
  assert.equal(h.count('update'), 0); assert.equal(h.count('digest'), 1);
});
test('HOST actual Security nonempty digest failure propagates unchanged after valid update', async () => {
  const error = Object.assign(new Error('Synthetic digest failure'), { code: 17630001 });
  const h = harness({ digestError: error }); await assert.rejects(h.security.sha256('abc'), e => e === error);
  assert.equal(h.count('update'), 1); assert.equal(h.count('digest'), 1);
});
test('HOST actual Security creates a fresh independent Md context after prior update failure', async () => {
  const error = new Error('Synthetic first context update failure'), h = harness({ updateError: error });
  await assert.rejects(h.security.sha256('private-fixture'), e => e === error);
  delete h.options.updateError; assert.equal(await h.security.sha256('abc'), ABC_SHA);
  assert.equal(h.count('create'), 2); assert.deepEqual(h.events.filter(e => e.kind === 'digest').map(e => e.id), [2]);
});
test('HOST actual Security concurrent empty finalization cannot consume a delayed nonempty context', async () => {
  const wait = deferred(), h = harness({ updateWait: wait.promise, emptyCodecUnavailable: true });
  const results = Promise.allSettled([h.security.sha256('abc'), h.security.sha256('')]);
  await Promise.resolve(); const beforeRelease = h.events.filter(e => e.kind === 'digest').map(e => e.id);
  wait.resolve(); const values = await results;
  assert.deepEqual(beforeRelease, [2]);
  assert.deepEqual(values, [{ status: 'fulfilled', value: ABC_SHA }, { status: 'fulfilled', value: EMPTY_SHA }]);
  assert.equal(h.count('create'), 2);
});
test('HOST actual Security does not normalize distinct Unicode strings before hashing', async () => {
  const h = harness(), one = await h.security.sha256('é'), two = await h.security.sha256('e\u0301');
  assert.equal(one, expected('é')); assert.equal(two, expected('e\u0301')); assert.notEqual(one, two);
});
test('HOST actual Security 1MiB of zero bytes is nonempty and must update before digest', async () => {
  await hashCheck('\0'.repeat(LIMIT));
});
test('HOST actual Security preserves UTF8 encoder failure before allocating an Md context', async () => {
  const error = new Error('Synthetic encoder failure'), h = harness({ encodeError: error });
  await assert.rejects(h.security.sha256('abc'), e => e === error); assert.deepEqual(h.events.map(e => e.kind), ['encode']);
});

test('HOST actual Security empty UTF8 remains exact when the native empty encoder returns undefined', async () => {
  const h = harness({ emptyCodecUnavailable: true });
  assert.equal(await h.security.sha256(''), EMPTY_SHA);
  completed(h, 0); assert.equal(h.count('encode'), 0);
  // Nonempty strings must still traverse the encoder and a separate Md context.
  assert.equal(await h.security.sha256('abc'), ABC_SHA);
  assert.equal(h.count('encode'), 1);
  assert.deepEqual(h.events.filter(e => e.kind === 'digest').map(e => e.id), [1, 2]);
});
test('HOST actual Security empty UTF8 bypasses an explicitly throwing native empty encoder', async () => {
  const error = new Error('Synthetic host empty encoder unavailable');
  const h = harness({ emptyEncodeError: error });
  assert.equal(await h.security.sha256(''), EMPTY_SHA);
  completed(h, 0); assert.equal(h.count('encode'), 0);
  assert.equal(await h.security.sha256('界面🙂'), expected('界面🙂'));
  assert.equal(h.count('encode'), 1);
});
test('HOST actual Security empty digest rejection wins over unavailable UTF8 and is never replaced with a constant', async () => {
  const error = new Error('Synthetic actual Md finalization failed');
  const h = harness({ emptyCodecUnavailable: true, digestError: error });
  await assert.rejects(h.security.sha256(''), e => e === error);
  assert.deepEqual(h.events.map(e => e.kind), ['create', 'digest']);
  assert.equal(h.count('update'), 0); assert.equal(h.count('encode'), 0);
});
test('HOST actual Security failed empty digest leaves the next invocation with a fresh isolated Md context', async () => {
  const error = new Error('Synthetic first empty context digest failure');
  const h = harness({ emptyEncodeError: new Error('Synthetic empty codec failure'), digestError: error });
  await assert.rejects(h.security.sha256(''), e => e === error);
  delete h.options.digestError;
  assert.equal(await h.security.sha256('abc'), ABC_SHA);
  assert.equal(await h.security.sha256(''), EMPTY_SHA);
  assert.deepEqual(h.events.filter(e => e.kind === 'create').length, 3);
  assert.deepEqual(h.events.filter(e => e.kind === 'digest').map(e => e.id), [1, 2, 3]);
  assert.deepEqual(h.events.filter(e => e.kind === 'update').map(e => e.id), [2]);
  assert.equal(h.count('encode'), 1);
});
