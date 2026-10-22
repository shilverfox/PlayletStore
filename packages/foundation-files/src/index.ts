export type FileArea =
  | "business"
  | "temporary"
  | "images"
  | "debug-artifacts"
  | "release-artifacts";
export type FileNamespace = {
  environment: string;
  moduleId: string;
  accountId?: string;
  area: FileArea;
};
export type FileRecord = { path: string; size: number };
export interface FileAdapter {
  write(path: string, bytes: Uint8Array): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  list(prefix: string): Promise<FileRecord[]>;
  remove(path: string): Promise<void>;
  /** Replace within one filesystem; partial target must never be visible. */
  commit(tempPath: string, targetPath: string): Promise<void>;
  freeBytes(): Promise<number>;
}
export class FileServiceError extends Error {
  readonly code: "invalid-path" | "quota" | "cancelled" | "protected";
  constructor(code: FileServiceError["code"]) {
    super(code);
    this.code = code;
  }
}
const areas: FileArea[] = [
  "business",
  "temporary",
  "images",
  "debug-artifacts",
  "release-artifacts",
];
export function validateFilePath(path: string): string {
  if (
    typeof path !== "string" ||
    !path ||
    !path
      .split("/")
      .every((part) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)) ||
    path.split("/").some((part) => part === "." || part === "..")
  )
    throw new FileServiceError("invalid-path");
  return path;
}
export function namespacePath(namespace: FileNamespace): string {
  if (!areas.includes(namespace.area))
    throw new FileServiceError("invalid-path");
  for (const value of [
    namespace.environment,
    namespace.moduleId,
    namespace.accountId ?? "public",
  ]) {
    if (
      typeof value !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
    )
      throw new FileServiceError("invalid-path");
  }
  return `${namespace.environment}/${namespace.moduleId}/${namespace.accountId === undefined ? "anonymous" : `account-${namespace.accountId}`}/${namespace.area}`;
}
/** Serializes accounting and commits per namespace in this service instance. */
export class FileService {
  private locks = new Map<string, Promise<void>>();
  private sequence = 0;
  constructor(privateAdapter: FileAdapter, limits: Record<FileArea, number>) {
    this.adapter = privateAdapter;
    this.limits = { ...limits };
    for (const area of areas)
      if (!Number.isSafeInteger(limits[area]) || limits[area] <= 0)
        throw new Error("Positive byte quotas required");
  }
  private readonly adapter: FileAdapter;
  private readonly limits: Record<FileArea, number>;
  private async locked<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let unlock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const tail = previous.then(() => gate);
    this.locks.set(key, tail);
    await previous;
    try {
      return await work();
    } finally {
      unlock();
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }
  async writeAtomic(
    namespace: FileNamespace,
    relativePath: string,
    value: Uint8Array,
    signal?: AbortSignal,
  ): Promise<void> {
    const prefix = namespacePath(namespace);
    const file = validateFilePath(relativePath);
    const target = `${prefix}/${file}`;
    if (!(value instanceof Uint8Array)) throw new TypeError("Expected bytes");
    const bytes = value.slice();
    const check = () => {
      if (signal?.aborted) throw new FileServiceError("cancelled");
    };
    await this.locked(prefix, async () => {
      check();
      const records = await this.adapter.list(prefix);
      const used = records.reduce((sum, item) => sum + item.size, 0);
      const existing = records.find((item) => item.path === target);
      if (namespace.area === "release-artifacts" && existing)
        throw new FileServiceError("protected");
      const replaced = existing?.size ?? 0;
      if (
        used - replaced + bytes.length > this.limits[namespace.area] ||
        (await this.adapter.freeBytes()) < bytes.length
      )
        throw new FileServiceError("quota");
      check();
      const temp = `${prefix}/temporary-${Date.now()}-${++this.sequence}.part`;
      let committed = false;
      try {
        await this.adapter.write(temp, bytes);
        check();
        await this.adapter.commit(temp, target);
        committed = true;
      } finally {
        if (!committed) await this.adapter.remove(temp);
      }
    });
  }
  async read(
    namespace: FileNamespace,
    relativePath: string,
  ): Promise<Uint8Array> {
    return this.adapter.read(
      `${namespacePath(namespace)}/${validateFilePath(relativePath)}`,
    );
  }
  async usage(
    namespace: FileNamespace,
  ): Promise<{ bytes: number; limit: number }> {
    const files = await this.adapter.list(namespacePath(namespace));
    return {
      bytes: files.reduce((sum, file) => sum + file.size, 0),
      limit: this.limits[namespace.area],
    };
  }
  async clear(namespace: FileNamespace): Promise<void> {
    if (namespace.area === "release-artifacts")
      throw new FileServiceError("protected");
    const prefix = namespacePath(namespace);
    await this.locked(prefix, async () => {
      for (const file of await this.adapter.list(prefix))
        await this.adapter.remove(file.path);
    });
  }
}
