/** Internal bootstrap keeps its controller factory, including old injection API. */
import { createNativeHostSession } from './host-session-platform.ts';
import { bootstrapHostSession as bootstrapRuntime } from './host-session-bootstrap-runtime.ts';
export function bootstrapHostSession(
  options: Parameters<typeof bootstrapRuntime>[0],
) {
  return bootstrapRuntime({
    ...options,
    createSession: options.createSession ?? createNativeHostSession,
  });
}
