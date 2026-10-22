import type {
  HealthCommit,
  HealthCommitAuthority,
  LaunchTicket,
} from '../../../../packages/foundation-release-runtime/src/index.ts';

import { validateHealthCommit } from '../../../../packages/foundation-release-runtime/src/health-commit.ts';

export type HealthProbeMode = 'native-ack' | 'native-first' | 'shared-marker';
export const healthProbeModes: readonly HealthProbeMode[] = [
  'native-first',
  'shared-marker',
  'native-ack',
];
const WINDOW_MS = 20_000;
const REPORT = 'staging/release-health-diagnostic-report.json';

/** Pause genuine health journal writes for external process-kill acceptance. */
export function createReleaseHealthProbe(options: {
  authority: HealthCommitAuthority;
  internalHost: boolean;
  mode: HealthProbeMode;
  platform: string;
  signal: AbortSignal;
  write: (path: string, value: string) => Promise<void>;
}) {
  if (!options.internalHost || !healthProbeModes.includes(options.mode))
    throw new Error('health-probe-not-internal');
  let paused = false;
  let ticket: LaunchTicket | undefined;
  const active = () => {
    if (options.signal.aborted) throw new Error('health-probe-cancelled');
  };
  const checked = (
    proof: HealthCommit | null,
    status: HealthCommit['status'],
  ) => {
    if (!proof) throw new Error('health-probe-proof-missing');
    validateHealthCommit(proof);
    if (
      proof.scopeKey !== options.authority.scopeKey ||
      proof.status !== status ||
      proof.id !== ticket?.id ||
      proof.releaseId !== ticket.releaseId ||
      proof.generation !== ticket.generation
    )
      throw new Error('health-probe-proof-mismatch');
    return proof;
  };
  const report = async (
    phase: 'completed' | HealthProbeMode,
    proof: HealthCommit,
  ) => {
    active();
    await options.write(
      REPORT,
      JSON.stringify({
        actualNativeAuthority: true,
        completed: phase === 'completed',
        mode: options.mode,
        observedAt: Date.now(),
        phase,
        platform: options.platform,
        proof,
        protocol: 'health-commit-v1',
        schemaVersion: 1,
        syntheticArtifact: false,
        ticket,
        windowMs: WINDOW_MS,
      }),
    );
  };
  const pause = async (phase: HealthProbeMode, proof: HealthCommit) => {
    active();
    if (paused) throw new Error('health-probe-reused');
    paused = true;
    await report(phase, proof);
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        options.signal.removeEventListener('abort', abort);
        reject(new Error('health-probe-cancelled'));
      };
      const timer = setTimeout(() => {
        options.signal.removeEventListener('abort', abort);
        resolve();
      }, WINDOW_MS);
      options.signal.addEventListener('abort', abort, { once: true });
      if (options.signal.aborted) abort();
    });
  };
  const authority: HealthCommitAuthority = {
    ack: async (proof) => {
      active();
      checked(proof, 'pending');
      if (options.mode === 'shared-marker') await pause('shared-marker', proof);
      await options.authority.ack(proof);
      const acknowledged = checked(
        await options.authority.read(),
        'acknowledged',
      );
      if (options.mode === 'native-ack')
        await pause('native-ack', acknowledged);
    },
    prepare: async (value) => {
      active();
      if (ticket) throw new Error('health-probe-reused');
      ticket = value;
      await options.authority.prepare(value);
      const prepared = checked(await options.authority.read(), 'pending');
      if (options.mode === 'native-first')
        await pause('native-first', prepared);
    },
    read: () => options.authority.read(),
    scopeKey: options.authority.scopeKey,
  };
  return {
    authority,
    finish: async () => {
      active();
      const proof = checked(await options.authority.read(), 'acknowledged');
      if (!paused) throw new Error('health-probe-window-missing');
      await report('completed', proof);
    },
  };
}
