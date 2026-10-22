import {
  createImageIdentityCleanup,
  type ImageIdentityBinding,
  validateImageIdentity,
} from "../../foundation-image/src/identity-cleanup.ts";
import type { FencedCleanupContext } from "./fenced-v2.ts";
/** The app ID is a trusted host constant, never a value from a module/link. */
export function createNativeIdentityImageCleanup(
  binding: ImageIdentityBinding,
  appId: string,
) {
  const service = createImageIdentityCleanup(binding);
  return async (context: FencedCleanupContext): Promise<void> => {
    if (context.signal.aborted) throw Error("cleanup-cancelled");
    const previous = context.previous;
    if (previous.accountId === null) return;
    const identity = validateImageIdentity({
      installation: previous.fence.installation,
      appId,
      environment: previous.fence.environment,
      accountId: previous.accountId,
      generation: previous.fence.generation,
    });
    // Never substitute context.next/accountGeneration or re-prepare during cleanup.
    await service.cleanupIdentity(identity, context.signal);
  };
}
