import common from '@ohos.app.ability.common';
import util from '@ohos.util';
import systemDateTime from '@ohos.systemDateTime';
import { BootCoordinator } from '@foundation/native-boot';
import { SessionStore, digest } from './SessionStore';
import {
  ReceiptRecord,
  SessionLedger,
  SessionFence,
  PublicSession,
  SessionCredentials,
  SessionReceipt,
  SessionReply,
  ProtocolInput,
  AttachInput,
  InspectInput,
  ExecuteInput,
  SessionError,
  requireSession,
  sessionId,
  integer,
  exact,
  clone,
  canonical,
  validateFence,
  validateCredentials,
  bump,
  tombstone
} from './SessionProtocol';
export interface SessionCapabilities {
  protocolVersion: number;
  atomicFence: boolean;
  secureTombstone: boolean;
  operationReceipts: boolean;
}
export interface SessionIdentity {
  accountId: string | null;
  appId: string;
  environment: string;
  generation: number;
  installation: string;
}
export class NativeSessionOwner {
  readonly realmId = util.generateRandomUUID(false);
  attached = false;
  closed = false;
}
/** Only native initialization owns context/environment; no RN method configures this service. */
export class SessionService {
  private static instance: SessionService | undefined = undefined;
  private readonly store: SessionStore;
  private readonly appId: string;
  private readonly environment: string;
  private constructor(context: common.UIAbilityContext, environment: string) {
    this.store = new SessionStore(context);
    this.appId = context.abilityInfo.bundleName;
    this.environment = environment;
  }
  static initialize(context: common.UIAbilityContext, environment: string): void {
    requireSession(['development', 'staging', 'production'].includes(environment));
    if (SessionService.instance) {
      requireSession(
        SessionService.instance.appId === context.abilityInfo.bundleName &&
          SessionService.instance.environment === environment,
        'Native Session configuration frozen'
      );
      return;
    }
    SessionService.instance = new SessionService(context, environment);
  }
  static current(): SessionService {
    requireSession(SessionService.instance !== undefined, 'Native Session not initialized');
    return SessionService.instance!;
  }
  applicationId(): string {
    return this.appId;
  }
  async assertAvailable(): Promise<void> {
    await this.store.probeProtectedStore();
  }
  private protocol(v: ProtocolInput, keys: string[]): void {
    exact(v, keys);
    requireSession(v.protocolVersion === 2, 'Invalid Session protocol');
  }
  private owner(l: SessionLedger, owner: NativeSessionOwner): void {
    requireSession(
      !owner.closed &&
        owner.attached &&
        l.state.fence.realmId === owner.realmId &&
        l.state.fence.environment === this.environment,
      'Stale Session owner'
    );
  }
  private async transaction<T>(bootId: string, work: () => Promise<T>): Promise<T> {
    return BootCoordinator.withSessionGate<T>(bootId, async () => this.store.locked<T>(work));
  }
  async capabilities(
    owner: NativeSessionOwner,
    input: ProtocolInput
  ): Promise<SessionCapabilities> {
    this.protocol(input, ['protocolVersion']);
    requireSession(!owner.closed);
    await this.store.probeProtectedStore();
    return {
      protocolVersion: 2,
      atomicFence: true,
      secureTombstone: true,
      operationReceipts: true
    };
  }
  async attach(owner: NativeSessionOwner, input: AttachInput): Promise<PublicSession> {
    this.protocol(input, ['protocolVersion', 'bootId', 'environment']);
    requireSession(
      !owner.closed && sessionId(input.bootId) && input.environment === this.environment
    );
    return this.transaction<PublicSession>(input.bootId, async () => {
      requireSession(!owner.closed);
      let l = await this.store.load();
      if (l === null) {
        l = {
          formatVersion: 2,
          sequence: 1,
          previousCipherHash: '',
          state: {
            fence: {
              installation: this.store.installationId(),
              bootId: input.bootId,
              realmId: owner.realmId,
              environment: this.environment,
              generation: 0,
              revision: 1
            },
            accountId: null,
            phase: 'anonymous',
            cleanupPending: false,
            expiresAt: null
          },
          credentials: null,
          pending: null,
          refresh: null,
          receipts: [],
          retirements: []
        };
        await this.store.save(l);
      } else if (owner.attached) {
        this.owner(l, owner);
        requireSession(l.state.fence.bootId === input.bootId);
        return clone(l.state);
      } else {
        requireSession(
          l.state.fence.bootId !== input.bootId,
          'Same Boot Session realm cannot be adopted'
        );
        requireSession(l.state.fence.environment === this.environment);
        l.state.fence.bootId = input.bootId;
        l.state.fence.realmId = owner.realmId;
        l.refresh = null;
        bump(l);
        await this.store.save(l);
      }
      owner.attached = true;
      return clone(l.state);
    });
  }
  async inspect(owner: NativeSessionOwner, input: InspectInput): Promise<SessionReceipt> {
    this.protocol(input, ['protocolVersion', 'bootId', 'environment', 'operationId']);
    requireSession(input.environment === this.environment && sessionId(input.operationId));
    return this.transaction<SessionReceipt>(input.bootId, async () => {
      const l = await this.store.load();
      requireSession(l !== null);
      this.owner(l!, owner);
      requireSession(l!.state.fence.bootId === input.bootId);
      const row = l!.receipts.find((r) => r.receipt.operationId === input.operationId);
      requireSession(row !== undefined, 'Unknown Session operation');
      return clone(row!.receipt);
    });
  }
  async execute(owner: NativeSessionOwner, x: ExecuteInput): Promise<SessionReply> {
    const fields = new Map<string, string[]>();
    fields.set('begin', ['intent', 'nextEnvironment']);
    fields.set('acknowledgeCleanup', ['ticket', 'completed']);
    fields.set('commit', ['ticket', 'accountId', 'credentials']);
    fields.set('beginRefresh', []);
    fields.set('commitRefresh', ['ticket', 'credentials']);
    fields.set('fail', ['ticket', 'reason']);
    requireSession(typeof x.kind === 'string' && fields.has(x.kind));
    this.protocol(
      x,
      ['protocolVersion', 'kind', 'operationId', 'fence'].concat(fields.get(x.kind)!)
    );
    requireSession(sessionId(x.operationId));
    validateFence(x.fence);
    const hash = digest(canonical(x));
    requireSession(
      new util.TextEncoder().encodeInto(canonical(x)).length <= 65536,
      'Session request too large'
    );
    return this.transaction<SessionReply>(x.fence.bootId, async () => {
      const loaded = await this.store.load();
      requireSession(loaded !== null);
      const l = loaded!;
      this.owner(l, owner);
      requireSession(l.state.fence.bootId === x.fence.bootId);
      const duplicate = l.receipts.find((r) => r.receipt.operationId === x.operationId);
      if (duplicate) {
        requireSession(
          duplicate.requestHash === hash,
          'Session operation id reused with different request'
        );
        const replay: SessionReply = { receipt: clone(duplicate.receipt) };
        if (duplicate.cleanupPrevious) replay.cleanupPrevious = clone(duplicate.cleanupPrevious);
        return replay;
      }
      let code = 'OK',
        ticket: string | null = null,
        previous: PublicSession | undefined = undefined,
        restore: SessionCredentials | undefined = undefined,
        restoreAccount: string | undefined = undefined;
      if (canonical(x.fence) !== canonical(l.state.fence)) code = 'STALE_FENCE';
      else if (x.kind === 'begin') {
        requireSession(
          ['restore', 'switch', 'logout', 'expire', 'revoke'].includes(x.intent!) &&
            x.nextEnvironment === this.environment
        );
        previous = clone(l.pending?.previous ?? l.state);
        if (x.intent === 'restore' && l.state.phase === 'authenticated' && l.credentials) {
          restore = clone(l.credentials);
          restoreAccount = l.state.accountId!;
        }
        ticket = util.generateRandomUUID(false);
        l.pending = {
          ticket,
          intent: x.intent!,
          previous,
          acknowledged: false,
          bootId: x.fence.bootId,
          realmId: owner.realmId
        };
        l.refresh = null;
        bump(l, true);
        tombstone(l, 'transitioning', true);
      } else if (x.kind === 'beginRefresh') {
        if (l.pending || l.refresh || l.state.phase !== 'authenticated') code = 'CLEANUP_REQUIRED';
        else if (l.state.expiresAt! <= Date.now()) code = 'EXPIRED';
        else {
          ticket = util.generateRandomUUID(false);
          l.refresh = {
            ticket,
            deadline: systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 60000,
            bootId: x.fence.bootId,
            realmId: owner.realmId
          };
          bump(l);
        }
      } else if (x.kind === 'commitRefresh') {
        const f = l.refresh;
        if (
          !f ||
          f.ticket !== x.ticket ||
          f.bootId !== x.fence.bootId ||
          f.realmId !== owner.realmId
        )
          code = 'STALE_FENCE';
        else if (
          f.deadline <= systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) ||
          !x.credentials ||
          x.credentials.expiresAt <= Date.now()
        )
          code = 'EXPIRED';
        else {
          validateCredentials(x.credentials, true);
          l.credentials = clone(x.credentials);
          l.state.expiresAt = x.credentials.expiresAt;
          l.refresh = null;
          ticket = x.ticket!;
          bump(l);
        }
      } else if (
        x.kind === 'fail' &&
        l.refresh &&
        l.refresh.ticket === x.ticket &&
        l.refresh.bootId === x.fence.bootId &&
        l.refresh.realmId === owner.realmId
      ) {
        requireSession(['authentication', 'cleanup', 'cancelled', 'expired'].includes(x.reason!));
        ticket = x.ticket!;
        l.pending = {
          ticket,
          intent: 'revoke',
          previous: clone(l.state),
          acknowledged: false,
          bootId: x.fence.bootId,
          realmId: owner.realmId
        };
        l.refresh = null;
        bump(l, true);
        tombstone(l, 'blocked', true);
      } else {
        const p = l.pending;
        if (
          !p ||
          p.ticket !== x.ticket ||
          p.bootId !== x.fence.bootId ||
          p.realmId !== owner.realmId
        )
          code = 'STALE_FENCE';
        else {
          ticket = p.ticket;
          if (x.kind === 'acknowledgeCleanup') {
            requireSession(
              Array.isArray(x.completed) &&
                x.completed.length === 5 &&
                new Set(x.completed).size === 5 &&
                ['network', 'query', 'images', 'debug', 'storage'].every((n: string) =>
                  x.completed!.includes(n)
                )
            );
            p.acknowledged = true;
            l.state.cleanupPending = false;
            bump(l);
          } else if (x.kind === 'commit') {
            if (['logout', 'expire', 'revoke'].includes(p.intent))
              requireSession(x.accountId === null && x.credentials === null);
            if (!p.acknowledged || l.state.cleanupPending) code = 'CLEANUP_REQUIRED';
            else if (x.accountId === null) {
              requireSession(x.credentials === null);
              tombstone(l, 'anonymous', false);
              l.pending = null;
              bump(l);
            } else if (
              !x.credentials ||
              !integer(x.credentials.expiresAt) ||
              x.credentials.expiresAt <= Date.now()
            )
              code = 'EXPIRED';
            else {
              requireSession(sessionId(x.accountId!));
              validateCredentials(x.credentials, true);
              l.credentials = clone(x.credentials);
              l.state.accountId = x.accountId!;
              l.state.expiresAt = x.credentials.expiresAt;
              l.state.phase = 'authenticated';
              l.state.cleanupPending = false;
              l.pending = null;
              bump(l);
            }
          } else if (x.kind === 'fail') {
            requireSession(
              ['authentication', 'cleanup', 'cancelled', 'expired'].includes(x.reason!)
            );
            p.acknowledged = false;
            l.refresh = null;
            bump(l, true);
            tombstone(l, 'blocked', true);
          }
        }
      }
      const receipt: SessionReceipt = {
        operationId: x.operationId,
        status: code === 'OK' ? 'committed' : 'rejected',
        code,
        state: clone(l.state),
        ticket
      };
      const row: ReceiptRecord = { requestHash: hash, receipt };
      if (previous) row.cleanupPrevious = clone(previous);
      l.receipts.push(row);
      while (l.receipts.length > 256) l.receipts.shift();
      await this.store.save(l);
      const reply: SessionReply = { receipt: clone(receipt) };
      if (previous) reply.cleanupPrevious = previous;
      if (restore) reply.restoreCandidate = { accountId: restoreAccount!, credentials: restore };
      return reply;
    });
  }
  /** Complete public authority for subordinate native identity registries; never credentials. */
  async withIdentityContext<T>(
    work: (
      state: PublicSession,
      previous: PublicSession | null,
      intent: string | null,
      ticket: string | null
    ) => Promise<T>
  ): Promise<T> {
    const boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<T>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(
        l !== null && l!.state.fence.bootId === boot.bootId,
        'Native Session not attached to current Boot'
      );
      return work(
        clone(l!.state),
        l!.pending ? clone(l!.pending!.previous) : null,
        l!.pending?.intent ?? null,
        l!.pending?.ticket ?? null
      );
    });
  }
  /** Trusted adapters run under Boot→Session; callbacks must not reenter either service. */
  async withCurrentIdentity<T>(
    work: (identity: SessionIdentity, fence: SessionFence) => Promise<T>
  ): Promise<T> {
    const boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<T>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(
        l !== null && l!.state.fence.bootId === boot.bootId,
        'Native Session not attached to current Boot'
      );
      return work(clone(this.identity(l!.state)), clone(l!.state.fence));
    });
  }
  async withCleanupPrevious<T>(
    ticket: string,
    work: (identity: SessionIdentity) => Promise<T>
  ): Promise<T> {
    requireSession(sessionId(ticket));
    const boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<T>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(
        l !== null &&
          l!.state.fence.bootId === boot.bootId &&
          l!.pending !== null &&
          l!.pending!.ticket === ticket,
        'Native Session cleanup unavailable'
      );
      return work(clone(this.identity(l!.pending!.previous)));
    });
  }
  /** Native-only read: authenticates the current Boot and sealed ledger; never bootstraps identity. */
  async currentIdentity(): Promise<SessionIdentity> {
    const boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<SessionIdentity>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(l !== null, 'Native Session not attached');
      requireSession(
        l!.state.fence.bootId === boot.bootId,
        'Session requires current Boot attachment'
      );
      return clone(this.identity(l!.state));
    });
  }
  /** The original cleanup identity comes only from the authenticated native transition. */
  async cleanupPrevious(ticket: string): Promise<SessionIdentity> {
    requireSession(sessionId(ticket));
    const boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<SessionIdentity>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(
        l !== null &&
          l!.state.fence.bootId === boot.bootId &&
          l!.pending !== null &&
          l!.pending!.ticket === ticket,
        'Native Session cleanup unavailable'
      );
      return clone(this.identity(l!.pending!.previous));
    });
  }
  private identity(l: PublicSession): SessionIdentity {
    return {
      appId: this.appId,
      installation: l.fence.installation,
      environment: l.fence.environment,
      generation: l.fence.generation,
      accountId: l.accountId
    };
  }
  private identityKey(i: SessionIdentity): string {
    exact(i, ['accountId', 'appId', 'environment', 'generation', 'installation']);
    requireSession(
      i.appId === this.appId &&
        i.environment === this.environment &&
        sessionId(i.installation) &&
        integer(i.generation) &&
        (i.accountId === null || sessionId(i.accountId))
    );
    return digest(canonical(i));
  }
  async withFence<T>(
    identity: SessionIdentity,
    fence: SessionFence,
    authentication: string,
    work: (token: string | null) => Promise<T>
  ): Promise<T> {
    const key = this.identityKey(identity);
    validateFence(fence);
    requireSession(['native-session', 'none'].includes(authentication));
    return this.transaction<T>(fence.bootId, async () => {
      const l = await this.store.load();
      if (l !== null && l.retirements.includes(key))
        throw new SessionError('Session identity retired', 'E_IDENTITY_RETIRED');
      if (
        l === null ||
        canonical(l.state.fence) !== canonical(fence) ||
        canonical(this.identity(l.state)) !== canonical(identity) ||
        l.state.cleanupPending ||
        !['anonymous', 'authenticated'].includes(l.state.phase)
      )
        throw new SessionError('Stale Session fence', 'E_STALE_FENCE');
      let token: string | null = null;
      if (authentication === 'native-session') {
        if (l!.state.phase !== 'authenticated' || l!.credentials === null)
          throw new SessionError('Native Session authentication required', 'E_AUTH_REQUIRED');
        if (l!.credentials!.expiresAt <= Date.now())
          throw new SessionError('Native Session expired', 'E_SESSION_EXPIRED');
        token = l!.credentials!.accessToken;
      }
      return work(token);
    });
  }
  async retire(identity: SessionIdentity, work: () => Promise<void>): Promise<void> {
    const key = this.identityKey(identity),
      boot = await BootCoordinator.state();
    requireSession(!boot.recoveryRequired);
    return this.transaction<void>(boot.bootId, async () => {
      const l = await this.store.load();
      requireSession(l !== null);
      if (!l!.retirements.includes(key)) {
        const current = canonical(this.identity(l!.state)),
          prior = l!.pending ? canonical(this.identity(l!.pending!.previous)) : '';
        requireSession(
          canonical(identity) === current || canonical(identity) === prior,
          'Cannot retire unrelated Session identity'
        );
        requireSession(l!.retirements.length < 12000, 'Session retirement capacity');
        l!.retirements.push(key);
        await this.store.save(l!);
      }
      await work();
    });
  }
}
