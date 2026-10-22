import {
  imageIdentityKey,
  validateImageIdentity,
  type ImageSessionIdentity,
  type ImageCleanupReceipt,
} from "./identity-cleanup.ts";
export type ImageIdentityLedgerIO = {
  /** A real OS lock; covers all readers, registration, image disk publication and cleanup. */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  read(): Promise<string | null>;
  writeAtomic(value: string): Promise<void>;
  /** Stop only matching tasks, release matching grants/decoded entries and their headers.
   * Must fence late producers before resolving. Called on every retry, including completed. */
  retireOwned(identity: ImageSessionIdentity): Promise<void>;
  /** Remove only this generation's derived namespace. Missing directory is success. */
  removeNamespace(identity: ImageSessionIdentity): Promise<void>;
};
type RecordState = {
  identity: ImageSessionIdentity;
  status: "prepared" | "pending" | "completed";
};
type Ledger = {
  formatVersion: 2;
  records: RecordState[];
  selection: ImageSessionIdentity | null;
};
const LIMIT = 256;
function parse(raw: string | null): Ledger {
  if (raw === null) return { formatVersion: 2, records: [], selection: null };
  if (new TextEncoder().encode(raw).length > 262144)
    throw Error("E_IMAGE_LEDGER_SIZE");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw Error("E_IMAGE_LEDGER_CORRUPT");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("E_IMAGE_LEDGER_CORRUPT");
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).sort().join(",") !== "formatVersion,records,selection" ||
    v.formatVersion !== 2 ||
    !Array.isArray(v.records) ||
    v.records.length > LIMIT
  )
    throw Error("E_IMAGE_LEDGER_CORRUPT");
  const seen = new Set<string>();
  const records = v.records.map((r: unknown): RecordState => {
    if (!r || typeof r !== "object" || Array.isArray(r))
      throw Error("E_IMAGE_LEDGER_CORRUPT");
    const item = r as Record<string, unknown>;
    if (
      Object.keys(item).sort().join(",") !== "identity,status" ||
      !["prepared", "pending", "completed"].includes(item.status as string)
    )
      throw Error("E_IMAGE_LEDGER_CORRUPT");
    const identity = validateImageIdentity(item.identity),
      key = imageIdentityKey(identity);
    if (seen.has(key)) throw Error("E_IMAGE_LEDGER_CORRUPT");
    seen.add(key);
    return { identity, status: item.status as RecordState["status"] };
  });
  const selection =
    v.selection === null ? null : validateImageIdentity(v.selection);
  return { formatVersion: 2, records, selection };
}
/** Shared executable transaction specification. It does not advertise native support.
 * Missing-file detection/bootstrap anchor and symlink-safe OS I/O are adapter duties;
 * read() may return null ONLY for a proven first installation, never lost ledger. */
export function createImageIdentityLedger(io: ImageIdentityLedgerIO) {
  const save = async (ledger: Ledger) => {
    const raw = JSON.stringify(ledger);
    if (new TextEncoder().encode(raw).length > 262144)
      throw Error("E_IMAGE_LEDGER_SIZE");
    await io.writeAtomic(raw);
  };
  const receipt = (
    identity: ImageSessionIdentity,
    status: ImageCleanupReceipt["status"],
  ): ImageCleanupReceipt => ({ protocolVersion: 2, identity, status });
  return {
    prepareIdentity(input: {
      protocolVersion: 2;
      identity: ImageSessionIdentity;
    }) {
      const identity = validateImageIdentity(input.identity);
      if (input.protocolVersion !== 2) throw Error("E_IMAGE_IDENTITY");
      return io.exclusive(async () => {
        const ledger = parse(await io.read()),
          key = imageIdentityKey(identity);
        const existing = ledger.records.find(
          (r) => imageIdentityKey(r.identity) === key,
        );
        if (existing && existing.status !== "prepared")
          throw Error("E_IMAGE_IDENTITY_RETIRED");
        if (!existing) {
          if (ledger.records.length >= LIMIT)
            throw Error("E_IMAGE_LEDGER_CAPACITY");
          ledger.records.push({ identity, status: "prepared" });
          await save(ledger);
        }
        return receipt(identity, "prepared");
      });
    },
    selectIdentity(input: {
      protocolVersion: 2;
      identity: ImageSessionIdentity;
    }) {
      const identity = validateImageIdentity(input.identity);
      if (input.protocolVersion !== 2) throw Error("E_IMAGE_IDENTITY");
      return io.exclusive(async () => {
        const ledger = parse(await io.read()),
          key = imageIdentityKey(identity),
          old = ledger.selection;
        if (
          !ledger.records.some(
            (r) =>
              imageIdentityKey(r.identity) === key && r.status === "prepared",
          )
        )
          throw Error("E_IMAGE_IDENTITY_RETIRED");
        if (
          old &&
          (identity.generation < old.generation ||
            (identity.generation === old.generation &&
              imageIdentityKey(old) !== key))
        )
          throw Error("E_IMAGE_IDENTITY_STALE");
        if (!old || imageIdentityKey(old) !== key) {
          ledger.selection = identity;
          await save(ledger);
        }
        return receipt(identity, "prepared");
      });
    },
    cleanupIdentity(input: {
      protocolVersion: 2;
      identity: ImageSessionIdentity;
    }) {
      const identity = validateImageIdentity(input.identity);
      if (input.protocolVersion !== 2) throw Error("E_IMAGE_IDENTITY");
      return io.exclusive(async () => {
        const ledger = parse(await io.read()),
          key = imageIdentityKey(identity);
        const existing = ledger.records.find(
          (r) => imageIdentityKey(r.identity) === key,
        );
        if (!existing) throw Error("E_IMAGE_IDENTITY_MIGRATION_REQUIRED");
        if (existing.status === "prepared") {
          existing.status = "pending";
          await save(ledger);
        }
        await io.retireOwned(identity);
        // Pending is durable before destructive work. A crash here retries exact
        // namespace, never current account/generation. Completed replay is safe.
        if (existing.status !== "completed") {
          await io.removeNamespace(identity);
          existing.status = "completed";
          await save(ledger);
        }
        return receipt(identity, "completed");
      });
    },
    /** Publication stays inside the same OS lock as retirement; no check/use gap. */
    publish<T>(identity: ImageSessionIdentity, work: () => Promise<T>) {
      const key = imageIdentityKey(identity);
      return io.exclusive(async () => {
        const ledger = parse(await io.read());
        if (
          !ledger.selection ||
          imageIdentityKey(ledger.selection) !== key ||
          !ledger.records.some(
            (r) =>
              imageIdentityKey(r.identity) === key && r.status === "prepared",
          )
        )
          throw Error("E_IMAGE_IDENTITY_RETIRED");
        return work();
      });
    },
  };
}
