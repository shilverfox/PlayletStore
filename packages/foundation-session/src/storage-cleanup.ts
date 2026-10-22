import {
  ScopedStorage,
  type Options,
  type Json,
} from "../../foundation-storage/src/index.ts";
import type { FencedCleanupContext, PublicSessionV2 } from "./fenced-v2.ts";

/** Must be durably resolved from the ORIGINAL identity, never the latest begin ticket. */
export type DurableStorageCleanupTarget<T extends Record<string, Json>> = {
  identity: Pick<PublicSessionV2, "accountId"> & {
    installation: string;
    environment: string;
    generation: number;
  };
  transactionId: string;
  expectedEpoch: string;
  options: Options<T>;
};

/** No fallback to capture-current, resume-only, or legacy clearAccount. */
export function createTransactionalStorageCleanup<
  T extends Record<string, Json>,
>(
  resolveDurableTarget: (
    previous: PublicSessionV2,
  ) => Promise<DurableStorageCleanupTarget<T> | null>,
) {
  return async (context: FencedCleanupContext): Promise<void> => {
    const check = () => {
      if (context.signal.aborted) throw Error("cleanup-cancelled");
    };
    check();
    // Anonymous has no account namespace; this does not assert other domains are empty.
    if (context.previous.accountId === null) return;
    const target = await resolveDurableTarget(context.previous);
    check();
    if (!target) throw Error("storage-cleanup-target-unsupported");
    const previous = context.previous;
    if (
      target.identity.accountId !== previous.accountId ||
      target.identity.installation !== previous.fence.installation ||
      target.identity.environment !== previous.fence.environment ||
      target.identity.generation !== previous.fence.generation ||
      target.options.scope.accountId !== previous.accountId ||
      target.options.scope.environment !== previous.fence.environment
    )
      throw Error("storage-cleanup-target-mismatch");
    const receipt = await ScopedStorage.clearAccountTransaction(
      target.options,
      {
        transactionId: target.transactionId,
        expectedEpoch: target.expectedEpoch,
      },
    );
    // A cancelled observer must not ACK even if the durable transaction completed.
    check();
    if (
      receipt.status !== "completed" ||
      receipt.oldEpoch !== target.expectedEpoch ||
      receipt.transactionId !== target.transactionId
    )
      throw Error("storage-cleanup-incomplete");
  };
}
