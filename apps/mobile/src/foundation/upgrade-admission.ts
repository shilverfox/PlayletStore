import type { UpgradeController } from '../../../../packages/foundation-app-upgrade/src/index.ts';

/** Once business has entered a realm, a compatibility withdrawal requires a fresh realm. */
export function createUpgradeAdmission(client: UpgradeController) {
  let entered = false;
  let restartRequired = false;
  let disposed = false;
  let value: Readonly<{ canMount: boolean; restartRequired: boolean }> =
    Object.freeze({
      canMount: client.canEnterModules(),
      restartRequired: false,
    });
  const listeners = new Set<() => void>();
  const reconcile = () => {
    const allowed = !disposed && client.canEnterModules();
    if (entered && !allowed) restartRequired = true;
    const canMount = allowed && !restartRequired;
    if (
      canMount !== value.canMount ||
      restartRequired !== value.restartRequired
    ) {
      value = Object.freeze({ canMount, restartRequired });
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          /* An observer must not prevent other subscribers from closing. */
        }
      }
    }
    return value;
  };
  const remove = client.subscribe(reconcile);
  return Object.freeze({
    dispose: () => {
      if (disposed) return;
      disposed = true;
      remove();
      reconcile();
      listeners.clear();
    },
    markEntered: () => {
      if (!reconcile().canMount) throw new Error('upgrade-entry-blocked');
      entered = true;
    },
    snapshot: reconcile,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
}
