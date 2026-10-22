import type { ModuleScope } from '../../../../packages/foundation-core/src/index.ts';

/** A successful initializer keeps its service alive; a timeout or host disposal cancels it. */
export function initializationLifetime(
  scope: ModuleScope,
  task: AbortSignal,
): AbortSignal {
  const controller = new AbortController();
  const abort = () => { controller.abort(); };
  scope.signal.addEventListener('abort', abort, { once: true });
  task.addEventListener('abort', abort, { once: true });
  scope.add(() => {
    scope.signal.removeEventListener('abort', abort);
    task.removeEventListener('abort', abort);
    abort();
  });
  if (scope.signal.aborted || task.aborted) abort();
  return controller.signal;
}
