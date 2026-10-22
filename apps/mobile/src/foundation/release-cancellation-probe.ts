import type {
  LaunchTicket,
  PolicyCancellation,
  PolicyCancellationAuthority,
} from '../../../../packages/foundation-release-runtime/src/index.ts';

export type CancellationProbeMode =
  | 'native-ack'
  | 'native-first'
  | 'shared-marker';
export const cancellationProbeModes: readonly CancellationProbeMode[] = [
  'native-first',
  'shared-marker',
  'native-ack',
];
const WINDOW_MS = 20_000;
const REPORT = 'staging/release-cancel-diagnostic-report.json';

/** Internal process-kill windows around real native/shared writes; no substitute proof or ACK. */
export function createReleaseCancellationProbe(options: {
  authority: PolicyCancellationAuthority;
  internalHost: boolean;
  mode: CancellationProbeMode;
  platform: string;
  signal: AbortSignal;
  write: (path: string, value: string) => Promise<void>;
}) {
  if (!options.internalHost || !cancellationProbeModes.includes(options.mode))
    throw new Error('cancel-probe-not-internal');
  let paused = false;
  const report = async (
    phase: 'completed' | CancellationProbeMode,
    proof: PolicyCancellation,
    ticket?: LaunchTicket,
  ) => {
    if (options.signal.aborted) throw new Error('cancel-probe-cancelled');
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
        schemaVersion: 1,
        syntheticArtifact: false,
        ticket,
        windowMs: WINDOW_MS,
      }),
    );
  };
  const pause = async (
    phase: CancellationProbeMode,
    proof: PolicyCancellation,
    ticket?: LaunchTicket,
  ) => {
    if (paused) throw new Error('cancel-probe-reused');
    paused = true;
    await report(phase, proof, ticket);
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        options.signal.removeEventListener('abort', abort);
        reject(new Error('cancel-probe-cancelled'));
      };
      const timer = setTimeout(() => {
        options.signal.removeEventListener('abort', abort);
        resolve();
      }, WINDOW_MS);
      options.signal.addEventListener('abort', abort, { once: true });
      if (options.signal.aborted) abort();
    });
  };
  const authority: PolicyCancellationAuthority = {
    ack: async (proof) => {
      if (options.mode === 'shared-marker') await pause('shared-marker', proof);
      await options.authority.ack(proof);
      if (options.mode === 'native-ack') {
        const acknowledged = await options.authority.read();
        if (acknowledged?.status !== 'acknowledged')
          throw new Error('cancel-probe-ack-missing');
        await pause('native-ack', acknowledged);
      }
    },
    read: () => options.authority.read(),
    scopeKey: options.authority.scopeKey,
  };
  return {
    afterNativeCancel: async (ticket: LaunchTicket) => {
      const proof = await options.authority.read();
      if (
        proof?.status !== 'pending' ||
        proof.id !== ticket.id ||
        proof.releaseId !== ticket.releaseId ||
        proof.generation !== ticket.generation
      )
        throw new Error('cancel-probe-proof-mismatch');
      if (options.mode === 'native-first')
        await pause('native-first', proof, ticket);
    },
    authority,
    finish: async () => {
      const proof = await options.authority.read();
      if (proof?.status !== 'acknowledged')
        throw new Error('cancel-probe-ack-missing');
      await report('completed', proof);
    },
  };
}
