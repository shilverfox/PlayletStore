import { validatePublicSessionV2, type PublicSessionV2 } from '../../foundation-session/src/fenced-v2.ts';

/** Public diagnostic metadata only. This checkpoint is never an authorization input. */
export type ImageIdentityCheckpoint = Readonly<{
  protocolVersion: 1;
  appId: string;
  platform: 'android' | 'ios';
  run: string;
  observedAt: number;
  session: PublicSessionV2;
}>;
export const IMAGE_IDENTITY_ROWS = [
  'initialPrivateLoaded', 'coldAuthenticatedFixture', 'coldBootChanged',
  'checkpointMatchesNativeIdentity', 'coldPrivateDisk', 'cleanupPreviousExact',
  'oldTokenInvalidAfterMainACK', 'bStartsWithoutOldACache', 'oldCleanupPreservesB',
  'newGenerationFromSession', 'newAStartsWithoutRetiredCache',
  'oldCleanupPreservesNewA', 'bCleanupPreservesNewA',
  'lateOldSelectionRejected', 'retiredPrepareRejected',
  'finalAnonymous', 'finalTokenInvalid',
] as const;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid-image-evidence');
  return value as Record<string, unknown>;
};
export function validateImageIdentityCheckpoint(value: unknown): ImageIdentityCheckpoint {
  const v = object(value);
  if (Object.keys(v).sort().join(',') !== 'appId,observedAt,platform,protocolVersion,run,session' ||
      v.protocolVersion !== 1 || typeof v.appId !== 'string' || !/^[A-Za-z0-9.-]{1,256}$/.test(v.appId) ||
      !['android', 'ios'].includes(String(v.platform)) || typeof v.run !== 'string' ||
      !/^image-identity-[0-9]+$/.test(v.run) || !Number.isSafeInteger(v.observedAt) || (v.observedAt as number) <= 0)
    throw Error('invalid-image-checkpoint');
  const session = validatePublicSessionV2(v.session);
  if (session.phase !== 'authenticated' || session.accountId !== 'image-identity-fixture-a' ||
      session.fence.environment !== 'development' || session.fence.generation < 1)
    throw Error('invalid-image-checkpoint-session');
  return Object.freeze({ ...v, session }) as ImageIdentityCheckpoint;
}
export function validateImageIdentityColdStart(checkpoint: ImageIdentityCheckpoint, current: PublicSessionV2, appId: string, platform: string) {
  const c = validateImageIdentityCheckpoint(checkpoint), s = validatePublicSessionV2(current);
  if (c.appId !== appId || c.platform !== platform || s.phase !== 'authenticated' ||
      s.accountId !== c.session.accountId || s.fence.environment !== c.session.fence.environment ||
      s.fence.installation !== c.session.fence.installation || s.fence.generation !== c.session.fence.generation ||
      s.fence.bootId === c.session.fence.bootId || s.fence.realmId === c.session.fence.realmId ||
      s.fence.revision <= c.session.fence.revision)
    throw Error('image-cold-continuity-required');
  return s;
}
/** Offline acceptance of reports exported by Root. Never launches, kills or modifies a device. */
export function validateImageIdentityEvidence(armedValue: unknown, coldValue: unknown) {
  const armed = object(armedValue), cold = object(coldValue), a = validateImageIdentityCheckpoint(armed.checkpoint);
  if (armed.diagnosticPhase !== 'armed' || armed.completed !== false || cold.diagnosticPhase !== 'completed' || cold.completed !== true ||
      typeof cold.run !== 'string' || !/^image-identity-[0-9]+$/.test(cold.run) ||
      !Number.isSafeInteger(armed.observedAt) || (armed.observedAt as number) < a.observedAt ||
      armed.platform !== a.platform || cold.platform !== a.platform || armed.run !== a.run || cold.run === a.run ||
      armed.nativeImageOnly !== true || cold.nativeImageOnly !== true ||
      armed.operatorAcknowledgementsOnly !== true || cold.operatorAcknowledgementsOnly !== true ||
      armed.productionFiveDomainCleanup !== false || cold.productionFiveDomainCleanup !== false ||
      armed.syntheticAuthentication !== true || cold.syntheticAuthentication !== true ||
      JSON.stringify(cold.checkpoint) !== JSON.stringify(armed.checkpoint)) throw Error('invalid-image-report-pair');
  const attached = validateImageIdentityColdStart(a, validatePublicSessionV2(cold.attachedSession), a.appId, a.platform);
  const previous = validatePublicSessionV2(cold.cleanupPreviousSession);
  if (JSON.stringify(previous) !== JSON.stringify(attached)) throw Error('invalid-image-cleanup-previous');
  const final = validatePublicSessionV2(cold.finalSession);
  const rows = object(cold.rows), armedRows = object(armed.rows);
  if (armedRows.initialPrivateLoaded !== true || IMAGE_IDENTITY_ROWS.some(key => rows[key] !== true) ||
      Object.values(rows).some(value => value !== true)) throw Error('image-checks-incomplete');
  const generations = cold.generations;
  if (!Array.isArray(generations) || generations.length !== 3 || generations.some((n, i) => !Number.isSafeInteger(n) || n <= (i === 0 ? attached.fence.generation : generations[i - 1])) ||
      final.phase !== 'anonymous' || final.accountId !== null || final.cleanupPending || final.fence.installation !== a.session.fence.installation ||
      final.fence.environment !== 'development' || final.fence.bootId !== attached.fence.bootId ||
      final.fence.realmId !== attached.fence.realmId || final.fence.generation !== generations[2] || final.fence.revision <= attached.fence.revision ||
      !Number.isSafeInteger(cold.observedAt) || (cold.observedAt as number) <= (armed.observedAt as number))
    throw Error('invalid-image-final-session');
  return Object.freeze({ platform: a.platform, checks: IMAGE_IDENTITY_ROWS.length, generations: [...generations], coldBootChanged: true, productionFiveDomainCleanup: false });
}
