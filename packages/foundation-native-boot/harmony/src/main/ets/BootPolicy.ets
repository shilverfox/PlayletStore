export interface ReleasePending {
  releaseId: string;
  launchId: string;
  generation: number;
  scopeKey?: string;
  deadlineElapsedMs?: number;
}
export interface ReleaseFailure {
  count: number;
  updatedAt: number;
}
export interface PolicyCancellation {
  scopeKey: string;
  releaseId: string;
  id: string;
  generation: number;
  bootId: string;
  status: string;
}
export interface HealthCommit {
  kind: string;
  scopeKey: string;
  releaseId: string;
  id: string;
  generation: number;
  bootId: string;
  status: string;
}
export interface FailureCommit extends HealthCommit {}
export interface BootLedger {
  schemaVersion: number;
  revision: number;
  binaryId: string;
  bootId: string;
  hostPending: boolean;
  hostFailures: number;
  releasePending: ReleasePending | null;
  releaseFailures: Record<string, ReleaseFailure>;
  startedAt: number;
  policyCancellation?: PolicyCancellation | null;
  healthCommit?: HealthCommit | null;
  failureCommit?: FailureCommit | null;
}
export interface BootState {
  schemaVersion: number;
  revision: number;
  bootId: string;
  hostFailures: number;
  hostPending: boolean;
  recoveryRequired: boolean;
  blockedReleaseIds: string[];
  reason: string;
}
const id = (value: string): boolean =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const release = (value: string): boolean =>
  typeof value === 'string' && /^r-[a-f0-9]{64}$/.test(value);
const scope = (value: string): boolean => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const generation = (value: number): boolean => Number.isSafeInteger(value) && value > 0;
export function validateRelease(p: ReleasePending): void {
  if (!p || !release(p.releaseId) || !id(p.launchId) || !generation(p.generation))
    throw new Error('Invalid release attempt');
  const keys = Object.keys(p).sort().join(',');
  if (
    ![
      'generation,launchId,releaseId',
      'deadlineElapsedMs,generation,launchId,releaseId',
      'deadlineElapsedMs,generation,launchId,releaseId,scopeKey'
    ].includes(keys)
  )
    throw new Error('Invalid release keys');
  if (
    p.deadlineElapsedMs !== undefined &&
    (!Number.isSafeInteger(p.deadlineElapsedMs) || p.deadlineElapsedMs < 0)
  )
    throw new Error('Invalid release deadline');
  if (p.scopeKey !== undefined && (!scope(p.scopeKey) || p.deadlineElapsedMs === undefined))
    throw new Error('Invalid release scope');
}
export function validateCancellation(p: PolicyCancellation): void {
  if (
    !p ||
    Object.keys(p).sort().join(',') !== 'bootId,generation,id,releaseId,scopeKey,status' ||
    !scope(p.scopeKey) ||
    !release(p.releaseId) ||
    !id(p.id) ||
    !id(p.bootId) ||
    !generation(p.generation) ||
    !['pending', 'acknowledged'].includes(p.status)
  )
    throw new Error('Invalid cancellation journal');
}
export function validateHealth(p: HealthCommit): void {
  if (
    !p ||
    Object.keys(p).sort().join(',') !== 'bootId,generation,id,kind,releaseId,scopeKey,status' ||
    p.kind !== 'healthy' ||
    !scope(p.scopeKey) ||
    !release(p.releaseId) ||
    !id(p.id) ||
    !id(p.bootId) ||
    !generation(p.generation) ||
    !['pending', 'acknowledged'].includes(p.status)
  )
    throw new Error('Invalid health journal');
}
export function validateFailureCommit(p: FailureCommit): void {
  if (!p || p.kind !== 'failed') throw new Error('Invalid failure journal');
  const normalized = JSON.parse(JSON.stringify(p)) as HealthCommit;
  normalized.kind = 'healthy';
  validateHealth(normalized);
}
function recordFailedAttempt(s: BootLedger, p: ReleasePending, bootId: string): void {
  if (!p.scopeKey) return;
  if (s.failureCommit || s.healthCommit || s.policyCancellation)
    throw new Error('Conflicting failure');
  s.failureCommit = {
    kind: 'failed',
    scopeKey: p.scopeKey,
    releaseId: p.releaseId,
    id: p.launchId,
    generation: p.generation,
    bootId,
    status: 'pending'
  };
}
export function validateLedger(s: BootLedger): void {
  if (!s) throw new Error('Missing boot ledger');
  // Authenticated legacy ledgers migrate in place; bad existing journal values are never replaced.
  if (s.policyCancellation === undefined) s.policyCancellation = null;
  if (s.healthCommit === undefined) s.healthCommit = null;
  if (
    Object.keys(s)
      .filter((key) => key !== 'failureCommit')
      .sort()
      .join(',') !==
      'binaryId,bootId,healthCommit,hostFailures,hostPending,policyCancellation,releaseFailures,releasePending,revision,schemaVersion,startedAt' ||
    s.schemaVersion !== 1 ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 0 ||
    !id(s.bootId) ||
    typeof s.binaryId !== 'string' ||
    s.binaryId.length < 1 ||
    s.binaryId.length > 512 ||
    /[\x00-\x1f]/.test(s.binaryId) ||
    typeof s.hostPending !== 'boolean' ||
    !Number.isSafeInteger(s.hostFailures) ||
    s.hostFailures < 0 ||
    s.hostFailures > 100 ||
    (s.hostFailures >= 3 && s.hostPending) ||
    !Number.isSafeInteger(s.startedAt) ||
    s.startedAt < 0 ||
    !s.releaseFailures ||
    typeof s.releaseFailures !== 'object' ||
    Array.isArray(s.releaseFailures) ||
    Object.keys(s.releaseFailures).length > 16
  )
    throw new Error('Invalid boot ledger');
  if (s.releasePending !== null) validateRelease(s.releasePending);
  if (s.policyCancellation !== null) {
    validateCancellation(s.policyCancellation);
    if (s.releasePending !== null || s.healthCommit !== null)
      throw new Error('Conflicting cancellation');
  }
  if (s.healthCommit !== null) {
    validateHealth(s.healthCommit);
    if (s.releasePending !== null || s.policyCancellation !== null)
      throw new Error('Conflicting health');
  }
  if (s.failureCommit !== undefined && s.failureCommit !== null) {
    validateFailureCommit(s.failureCommit);
    if (s.releasePending !== null || s.healthCommit !== null || s.policyCancellation !== null)
      throw new Error('Conflicting failure');
  }
  for (const key of Object.keys(s.releaseFailures)) {
    const f = s.releaseFailures[key];
    if (
      !release(key) ||
      !f ||
      Object.keys(f).sort().join(',') !== 'count,updatedAt' ||
      !Number.isSafeInteger(f.count) ||
      f.count < 1 ||
      f.count > 100 ||
      !Number.isSafeInteger(f.updatedAt) ||
      f.updatedAt < 0
    )
      throw new Error('Invalid release failure');
  }
}
function removeFailure(s: BootLedger, key: string): void {
  const next: Record<string, ReleaseFailure> = {};
  for (const name of Object.keys(s.releaseFailures))
    if (name !== key) next[name] = s.releaseFailures[name];
  s.releaseFailures = next;
}
export function failure(s: BootLedger, releaseId: string, now: number): void {
  s.releaseFailures[releaseId] = {
    count: Math.min(100, (s.releaseFailures[releaseId]?.count ?? 0) + 1),
    updatedAt: now
  };
  const keys = Object.keys(s.releaseFailures).sort(
    (a: string, b: string) => s.releaseFailures[a].updatedAt - s.releaseFailures[b].updatedAt
  );
  while (keys.length > 16) removeFailure(s, keys.shift()!);
}
export function rotate(
  s: BootLedger,
  binaryId: string,
  bootId: string,
  now: number,
  retry: boolean = false
): void {
  validateLedger(s);
  if (s.releasePending) {
    recordFailedAttempt(s, s.releasePending, s.bootId);
    failure(s, s.releasePending.releaseId, now);
  }
  s.releasePending = null;
  s.hostFailures =
    retry || s.binaryId !== binaryId ? 0 : Math.min(100, s.hostFailures + (s.hostPending ? 1 : 0));
  s.binaryId = binaryId;
  s.bootId = bootId;
  s.startedAt = now;
  s.hostPending = s.hostFailures < 3;
  s.revision++;
}
export function publicState(s: BootLedger): BootState {
  return {
    schemaVersion: 1,
    revision: s.revision,
    bootId: s.bootId,
    hostFailures: s.hostFailures,
    hostPending: s.hostPending,
    recoveryRequired: s.hostFailures >= 3,
    blockedReleaseIds: Object.keys(s.releaseFailures).filter(
      (key: string) => s.releaseFailures[key].count >= 3
    ),
    reason: s.hostFailures > 0 ? 'incomplete-startup' : 'normal'
  };
}
export function assertBoot(s: BootLedger, bootId: string): void {
  if (s.bootId !== bootId || s.hostFailures >= 3) throw new Error('Stale or blocked boot');
}
export function startRelease(
  s: BootLedger,
  bootId: string,
  p: ReleasePending,
  elapsed?: number
): void {
  validateLedger(s);
  validateRelease(p);
  assertBoot(s, bootId);
  if (
    s.releasePending ||
    s.policyCancellation ||
    s.healthCommit ||
    s.failureCommit ||
    (s.releaseFailures[p.releaseId]?.count ?? 0) >= 3
  )
    throw new Error('Pending or blocked release');
  s.releasePending =
    elapsed === undefined
      ? p
      : {
          releaseId: p.releaseId,
          launchId: p.launchId,
          generation: p.generation,
          deadlineElapsedMs: elapsed + 15000
        };
  s.revision++;
}
export function startScopedRelease(
  s: BootLedger,
  bootId: string,
  p: ReleasePending,
  scopeKey: string,
  elapsed: number
): void {
  validateLedger(s);
  assertBoot(s, bootId);
  if (!scope(scopeKey) || !Number.isSafeInteger(elapsed) || elapsed < 0)
    throw new Error('Invalid scoped release');
  if (
    s.policyCancellation &&
    (s.policyCancellation.status !== 'acknowledged' || s.policyCancellation.scopeKey !== scopeKey)
  )
    throw new Error('Cancellation recovery required');
  if (
    s.healthCommit &&
    (s.healthCommit.status !== 'acknowledged' || s.healthCommit.scopeKey !== scopeKey)
  )
    throw new Error('Health recovery required');
  if (
    s.failureCommit &&
    (s.failureCommit.status !== 'acknowledged' || s.failureCommit.scopeKey !== scopeKey)
  )
    throw new Error('Failure recovery required');
  s.policyCancellation = null;
  s.healthCommit = null;
  if (s.failureCommit !== undefined) s.failureCommit = null;
  startRelease(s, bootId, p, elapsed);
  s.releasePending!.scopeKey = scopeKey;
}
function matching(s: BootLedger, bootId: string, p: ReleasePending): ReleasePending {
  validateRelease(p);
  assertBoot(s, bootId);
  const old = s.releasePending;
  if (
    !old ||
    old.releaseId !== p.releaseId ||
    old.launchId !== p.launchId ||
    old.generation !== p.generation
  )
    throw new Error('Stale release result');
  return old;
}
export function finishRelease(
  s: BootLedger,
  bootId: string,
  p: ReleasePending,
  healthy: boolean,
  now: number,
  elapsed?: number
): void {
  if (!healthy && s.failureCommit) {
    const prior = s.failureCommit;
    assertBoot(s, bootId);
    validateFailureCommit(prior);
    if (
      prior.bootId === bootId &&
      prior.releaseId === p.releaseId &&
      prior.id === p.launchId &&
      prior.generation === p.generation
    )
      return;
    throw new Error('Stale failure');
  }
  const old = matching(s, bootId, p);
  if (typeof healthy !== 'boolean') throw new Error('Invalid health');
  if (
    healthy &&
    old.deadlineElapsedMs !== undefined &&
    (elapsed === undefined || elapsed > old.deadlineElapsedMs)
  )
    throw new Error('Release health deadline expired');
  if (healthy) removeFailure(s, p.releaseId);
  else {
    recordFailedAttempt(s, old, bootId);
    failure(s, p.releaseId, now);
  }
  s.releasePending = null;
  s.revision++;
}
export function cancelRelease(s: BootLedger, bootId: string, p: ReleasePending): void {
  validateLedger(s);
  assertBoot(s, bootId);
  const prior = s.policyCancellation;
  if (prior) {
    if (
      prior.bootId !== bootId ||
      prior.releaseId !== p.releaseId ||
      prior.id !== p.launchId ||
      prior.generation !== p.generation
    )
      throw new Error('Stale cancellation');
    return;
  }
  const old = matching(s, bootId, p);
  if (!old.scopeKey || s.healthCommit) throw new Error('Unscoped cancellation');
  s.policyCancellation = {
    scopeKey: old.scopeKey,
    releaseId: p.releaseId,
    id: p.launchId,
    generation: p.generation,
    bootId,
    status: 'pending'
  };
  s.releasePending = null;
  s.revision++;
}
export function prepareHealth(
  s: BootLedger,
  bootId: string,
  p: ReleasePending,
  scopeKey: string,
  elapsed: number
): void {
  validateLedger(s);
  validateRelease(p);
  assertBoot(s, bootId);
  if (!Number.isSafeInteger(elapsed) || elapsed < 0) throw new Error('Invalid readiness clock');
  const prior = s.healthCommit;
  if (prior) {
    if (
      prior.bootId !== bootId ||
      prior.scopeKey !== scopeKey ||
      prior.releaseId !== p.releaseId ||
      prior.id !== p.launchId ||
      prior.generation !== p.generation
    )
      throw new Error('Stale healthy preparation');
    return;
  }
  const old = matching(s, bootId, p);
  if (
    !scope(scopeKey) ||
    old.scopeKey !== scopeKey ||
    old.deadlineElapsedMs === undefined ||
    elapsed > old.deadlineElapsedMs ||
    s.policyCancellation
  )
    throw new Error('Unscoped or expired readiness');
  s.healthCommit = {
    kind: 'healthy',
    scopeKey,
    releaseId: p.releaseId,
    id: p.launchId,
    generation: p.generation,
    bootId,
    status: 'pending'
  };
  s.releasePending = null;
  s.revision++;
}
export function ackCancellation(
  s: BootLedger,
  bootId: string,
  scopeKey: string,
  p: ReleasePending,
  originBootId: string
): void {
  validateLedger(s);
  assertBoot(s, bootId);
  const j = s.policyCancellation;
  if (
    !j ||
    j.scopeKey !== scopeKey ||
    j.releaseId !== p.releaseId ||
    j.id !== p.launchId ||
    j.generation !== p.generation ||
    j.bootId !== originBootId
  )
    throw new Error('Cancellation proof mismatch');
  if (j.status === 'pending') {
    j.status = 'acknowledged';
    s.revision++;
  }
}
export function ackHealth(
  s: BootLedger,
  bootId: string,
  scopeKey: string,
  p: ReleasePending,
  originBootId: string
): void {
  validateLedger(s);
  assertBoot(s, bootId);
  const j = s.healthCommit;
  if (
    !j ||
    j.scopeKey !== scopeKey ||
    j.releaseId !== p.releaseId ||
    j.id !== p.launchId ||
    j.generation !== p.generation ||
    j.bootId !== originBootId
  )
    throw new Error('Health proof mismatch');
  if (j.status === 'pending') {
    j.status = 'acknowledged';
    removeFailure(s, p.releaseId);
    s.revision++;
  }
}

export function ackFailure(
  s: BootLedger,
  bootId: string,
  scopeKey: string,
  p: ReleasePending,
  originBootId: string
): void {
  validateLedger(s);
  assertBoot(s, bootId);
  const journal = s.failureCommit;
  if (
    !journal ||
    journal.scopeKey !== scopeKey ||
    journal.releaseId !== p.releaseId ||
    journal.id !== p.launchId ||
    journal.generation !== p.generation ||
    journal.bootId !== originBootId
  )
    throw new Error('Failure proof mismatch');
  if (journal.status === 'pending') {
    journal.status = 'acknowledged';
    s.revision++;
  }
}
