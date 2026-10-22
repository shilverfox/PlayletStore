import test from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_IDENTITY_ROWS, validateImageIdentityColdStart, validateImageIdentityCheckpoint, validateImageIdentityEvidence } from './identity-diagnostic.ts';
const session = (generation = 1, boot = 'boot-armed', revision = 4) => ({ accountId: 'image-identity-fixture-a', cleanupPending: false, expiresAt: 123456789, phase: 'authenticated', fence: { installation: 'installation-one', bootId: boot, realmId: `${boot}-realm`, environment: 'development', generation, revision } });
const fixture = () => {
  const checkpoint = validateImageIdentityCheckpoint({ protocolVersion: 1, appId: 'com.fixture', platform: 'android', run: 'image-identity-100', observedAt: 100, session: session() });
  const base = { platform: 'android', nativeImageOnly: true, operatorAcknowledgementsOnly: true, productionFiveDomainCleanup: false, syntheticAuthentication: true, checkpoint };
  return {
    armed: { ...base, completed: false, diagnosticPhase: 'armed', run: checkpoint.run, observedAt: 101, rows: { initialPrivateLoaded: true } },
    cold: { ...base, completed: true, diagnosticPhase: 'completed', run: 'image-identity-200', observedAt: 210, attachedSession: session(1, 'boot-cold', 5), cleanupPreviousSession: session(1, 'boot-cold', 5), finalSession: { ...session(4, 'boot-cold', 15), accountId: null, expiresAt: null, phase: 'anonymous' }, generations: [2, 3, 4], rows: Object.fromEntries(IMAGE_IDENTITY_ROWS.map(key => [key, true])) },
  };
};
test('offline acceptance requires complete paired native evidence and exact anonymous final generation', () => {
  const { armed, cold } = fixture();
  assert.equal(validateImageIdentityEvidence(armed, cold).checks, 17);
  for (const key of IMAGE_IDENTITY_ROWS) assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, rows: { ...cold.rows, [key]: false } }));
  assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, finalSession: { ...cold.finalSession, fence: { ...cold.finalSession.fence, generation: 5 } } }));
  assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, generations: [2, 2, 4] }));
  assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, cleanupPreviousSession: session(2, 'boot-cold', 5) }));
});
test('cold continuity rejects same boot, foreign installation/account/scope and invented checkpoint generation', () => {
  const { armed, cold } = fixture();
  const checkpoint = armed.checkpoint;
  for (const candidate of [session(), { ...cold.attachedSession, accountId: 'foreign' }, { ...cold.attachedSession, fence: { ...cold.attachedSession.fence, installation: 'other' } }, session(2, 'boot-cold', 5), session(1, 'boot-cold', 4)])
    assert.throws(() => validateImageIdentityColdStart(checkpoint, candidate as never, 'com.fixture', 'android'));
  assert.throws(() => validateImageIdentityColdStart(checkpoint, cold.attachedSession as never, 'com.other', 'android'));
  assert.throws(() => validateImageIdentityCheckpoint({ ...checkpoint, credentials: 'forbidden' }));
});
test('reports cannot silently claim real authentication or production five-domain cleanup', () => {
  const { armed, cold } = fixture();
  for (const changes of [{ syntheticAuthentication: false }, { productionFiveDomainCleanup: true }, { operatorAcknowledgementsOnly: false }, { nativeImageOnly: false }])
    assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, ...changes }));
  assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, checkpoint: { ...cold.checkpoint, run: 'image-identity-999' } }));
  assert.throws(() => validateImageIdentityEvidence(armed, { ...cold, rows: { ...cold.rows, unexpectedFailure: false } }));
});
