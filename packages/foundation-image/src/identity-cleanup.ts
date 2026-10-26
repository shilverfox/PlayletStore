/** Native capabilities must explicitly advertise this contract. Legacy clear(account)
 * is not a safe fallback: its target is the current process account. */
export type ImageSessionIdentity = Readonly<{
  installation: string;
  appId: string;
  environment: "development" | "staging" | "production";
  accountId: string;
  generation: number;
}>;
export type ImageCleanupReceipt = Readonly<{
  protocolVersion: 2;
  identity: ImageSessionIdentity;
  status: "prepared" | "completed";
}>;
export type ImageIdentityBinding = {
  capabilities: Readonly<Record<string, unknown>>;
  prepareIdentity?(input: {
    protocolVersion: 2;
    identity: ImageSessionIdentity;
  }): Promise<unknown>;
  cleanupIdentity?(input: {
    protocolVersion: 2;
    identity: ImageSessionIdentity;
  }): Promise<unknown>;
};
const keys = [
  "installation",
  "appId",
  "environment",
  "accountId",
  "generation",
];
export function validateImageIdentity(value: unknown): ImageSessionIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("E_IMAGE_IDENTITY");
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(v, k)) ||
    ["installation", "appId", "accountId"].some(
      (k) =>
        typeof v[k] !== "string" ||
        (v[k] as string).trim() !== v[k] ||
        !(v[k] as string).length ||
        (v[k] as string).length > 256 ||
        /[\x00-\x1f\x7f]/.test(v[k] as string),
    ) ||
    !["development", "staging", "production"].includes(
      v.environment as string,
    ) ||
    !Number.isSafeInteger(v.generation) ||
    (v.generation as number) < 1
  )
    throw Error("E_IMAGE_IDENTITY");
  return Object.freeze({
    installation: v.installation as string,
    appId: v.appId as string,
    environment: v.environment as ImageSessionIdentity["environment"],
    accountId: v.accountId as string,
    generation: v.generation as number,
  });
}
export function imageIdentityKey(value: ImageSessionIdentity): string {
  const v = validateImageIdentity(value);
  return JSON.stringify([
    v.installation,
    v.appId,
    v.environment,
    v.accountId,
    v.generation,
  ]);
}
export function validateImageCleanupReceipt(
  value: unknown,
  identity: ImageSessionIdentity,
  status: ImageCleanupReceipt["status"],
): ImageCleanupReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("E_IMAGE_CLEANUP_PROTOCOL");
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).sort().join(",") !== "identity,protocolVersion,status" ||
    v.protocolVersion !== 2 ||
    v.status !== status ||
    imageIdentityKey(validateImageIdentity(v.identity)) !==
      imageIdentityKey(identity)
  )
    throw Error("E_IMAGE_CLEANUP_PROTOCOL");
  return Object.freeze({
    protocolVersion: 2,
    identity: validateImageIdentity(v.identity),
    status,
  });
}
export function createImageIdentityCleanup(binding: ImageIdentityBinding) {
  if (
    binding?.capabilities?.durableIdentityCleanup !== 2 ||
    typeof binding.prepareIdentity !== "function" ||
    typeof binding.cleanupIdentity !== "function"
  )
    throw Error("E_IMAGE_IDENTITY_UNSUPPORTED");
  const invoke = async (
    identity: ImageSessionIdentity,
    status: ImageCleanupReceipt["status"],
    signal?: AbortSignal,
  ) => {
    if (signal?.aborted) throw Error("E_IMAGE_CANCELLED");
    const stable = validateImageIdentity(identity);
    const raw = await (status === "prepared"
      ? binding.prepareIdentity!({ protocolVersion: 2, identity: stable })
      : binding.cleanupIdentity!({ protocolVersion: 2, identity: stable }));
    // Cancellation cannot undo a durable operation. Retrying this exact identity is
    // required; the cancelled observer must not acknowledge a session cleanup.
    if (signal?.aborted) throw Error("E_IMAGE_CANCELLED");
    return validateImageCleanupReceipt(raw, stable, status);
  };
  return {
    prepareIdentity: (identity: ImageSessionIdentity, signal?: AbortSignal) =>
      invoke(identity, "prepared", signal),
    cleanupIdentity: (identity: ImageSessionIdentity, signal?: AbortSignal) =>
      invoke(identity, "completed", signal),
  };
}
