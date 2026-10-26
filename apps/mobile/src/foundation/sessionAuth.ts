import type {
  AuthProvider,
  AuthSnapshot,
} from '@foundation/network';
import type { SessionManager } from '@foundation/session';

export function createSessionAuthProvider(
  manager: SessionManager,
  scopeId: string,
): AuthProvider {
  const capture = (): AuthSnapshot => {
    const snapshot = manager.snapshot();
    const authorization = manager.getAuthorization();
    return {
      generation: snapshot.generation,
      scopeId,
      ...(authorization === null ? {} : { authorization }),
      signal: manager.scope.signal,
    };
  };
  return {
    capture,
    isCurrent: (snapshot) =>
      snapshot.scopeId === scopeId && manager.isCurrent(snapshot.generation),
    refresh: async (snapshot) => {
      if (
        snapshot.scopeId !== scopeId ||
        !manager.isCurrent(snapshot.generation)
      )
        throw new Error('Stale session');
      await manager.refresh();
      if (!manager.isCurrent(snapshot.generation))
        throw new Error('Stale session');
      return capture();
    },
  };
}
