export interface SessionFence {
  installation: string;
  bootId: string;
  realmId: string;
  environment: string;
  generation: number;
  revision: number;
}
export interface PublicSession {
  fence: SessionFence;
  accountId: string | null;
  phase: string;
  cleanupPending: boolean;
  expiresAt: number | null;
}
export interface SessionCredentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}
export interface SessionReceipt {
  operationId: string;
  status: string;
  code: string;
  state: PublicSession;
  ticket: string | null;
}
export interface SessionCandidate {
  accountId: string;
  credentials: SessionCredentials;
}
export interface SessionReply {
  receipt: SessionReceipt;
  cleanupPrevious?: PublicSession;
  restoreCandidate?: SessionCandidate;
}
export interface ProtocolInput {
  protocolVersion: number;
}
export interface AttachInput extends ProtocolInput {
  bootId: string;
  environment: string;
}
export interface InspectInput extends AttachInput {
  operationId: string;
}
export interface ExecuteInput extends ProtocolInput {
  kind: string;
  operationId: string;
  fence: SessionFence;
  intent?: string;
  nextEnvironment?: string;
  ticket?: string;
  completed?: string[];
  accountId?: string | null;
  credentials?: SessionCredentials | null;
  reason?: string;
}
export interface Transition {
  ticket: string;
  intent: string;
  previous: PublicSession;
  acknowledged: boolean;
  bootId: string;
  realmId: string;
}
export interface Refresh {
  ticket: string;
  deadline: number;
  bootId: string;
  realmId: string;
}
export interface ReceiptRecord {
  requestHash: string;
  receipt: SessionReceipt;
  cleanupPrevious?: PublicSession;
}
export interface SessionLedger {
  formatVersion: number;
  sequence: number;
  previousCipherHash: string;
  state: PublicSession;
  credentials: SessionCredentials | null;
  pending: Transition | null;
  refresh: Refresh | null;
  receipts: ReceiptRecord[];
  retirements: string[];
}
export class SessionError extends Error {
  code: string;
  constructor(message: string, code: string = 'E_SESSION_UNAVAILABLE') {
    super(message);
    this.code = code;
  }
}
export function requireSession(ok: boolean, message: string = 'Session unavailable'): void {
  if (!ok) throw new SessionError(message);
}
export function sessionId(value: string): boolean {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value);
}
export function integer(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
export function exact(value: Object, keys: string[]): void {
  requireSession(value !== null && typeof value === 'object' && !Array.isArray(value));
  requireSession(
    Object.keys(value).sort().join(',') === keys.slice().sort().join(','),
    'Invalid Session fields'
  );
}
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
export function validateFence(f: SessionFence): void {
  exact(f, ['installation', 'bootId', 'realmId', 'environment', 'generation', 'revision']);
  requireSession(
    [f.installation, f.bootId, f.realmId, f.environment].every((x: string) => sessionId(x)) &&
      ['development', 'staging', 'production'].includes(f.environment) &&
      integer(f.generation) &&
      integer(f.revision)
  );
}
export function validateState(s: PublicSession): void {
  exact(s, ['fence', 'accountId', 'phase', 'cleanupPending', 'expiresAt']);
  validateFence(s.fence);
  requireSession(
    ['anonymous', 'authenticated', 'transitioning', 'blocked'].includes(s.phase) &&
      typeof s.cleanupPending === 'boolean'
  );
  if (s.phase === 'authenticated')
    requireSession(
      s.accountId !== null &&
        sessionId(s.accountId) &&
        s.expiresAt !== null &&
        integer(s.expiresAt) &&
        !s.cleanupPending
    );
  else requireSession(s.accountId === null && s.expiresAt === null);
  if (s.phase === 'anonymous') requireSession(!s.cleanupPending);
}
export function validateCredentials(c: SessionCredentials, future: boolean): void {
  requireSession(c !== null && typeof c === 'object');
  const keys = Object.keys(c);
  requireSession(
    keys.includes('accessToken') &&
      keys.includes('expiresAt') &&
      keys.every((k: string) => ['accessToken', 'refreshToken', 'expiresAt'].includes(k))
  );
  requireSession(
    typeof c.accessToken === 'string' &&
      /^[\x21-\x7e]{1,16384}$/.test(c.accessToken) &&
      integer(c.expiresAt) &&
      c.expiresAt > 0 &&
      (!future || c.expiresAt > Date.now())
  );
  if (c.refreshToken !== undefined)
    requireSession(
      typeof c.refreshToken === 'string' && /^[\x21-\x7e]{1,16384}$/.test(c.refreshToken)
    );
}
export function bump(l: SessionLedger, generation: boolean = false): void {
  requireSession(
    l.state.fence.revision < Number.MAX_SAFE_INTEGER &&
      (!generation || l.state.fence.generation < Number.MAX_SAFE_INTEGER)
  );
  l.state.fence.revision++;
  if (generation) l.state.fence.generation++;
}
export function tombstone(l: SessionLedger, phase: string, pending: boolean): void {
  l.state.accountId = null;
  l.state.expiresAt = null;
  l.state.phase = phase;
  l.state.cleanupPending = pending;
  l.credentials = null;
}
export function canonical(value: Object | null): string {
  if (value === null) return 'null';
  if (Array.isArray(value))
    return '[' + (value as Object[]).map((v: Object) => canonical(v)).join(',') + ']';
  if (typeof value === 'object') {
    const v = value as Record<string, Object>;
    return (
      '{' +
      Object.keys(v)
        .sort()
        .map((k: string) => JSON.stringify(k) + ':' + canonical(v[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
