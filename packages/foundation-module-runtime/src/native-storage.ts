import {
  commitRepair,
  recoverRepairs,
  matchesInventory,
  type RepairRegistration,
} from "./repair-transactions.ts";
import { safePath, validatePointer } from "./index.ts";
import type { ModuleStorage, Pointer, SignedArtifact } from "./index.ts";
/** All paths are native-controlled relative handles; text APIs are bounded to small JSON. */
export interface NativeModuleFileBinding {
  listChildren(path: string): Promise<{ name: string; isDirectory: boolean }[]>;
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  removeTree(path: string): Promise<void>;
  moveDirectory(source: string, target: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
  inspectFile(path: string): Promise<{ size: number; sha256: string }>;
}
export class NativeModuleStorage implements ModuleStorage {
  private binding: NativeModuleFileBinding;
  private createId: () => string;
  private beforeCreateStage: ((
    namespace: string,
    stage: string,
  ) => Promise<void>) | undefined;
  private beforeCreateRepair: ((
    namespace: string,
    registration: RepairRegistration,
  ) => Promise<void>) | undefined;
  constructor(
    binding: NativeModuleFileBinding,
    createId: () => string,
    options: {
      beforeCreateStage?: (namespace: string, stage: string) => Promise<void>;
      beforeCreateRepair?: (
        namespace: string,
        registration: RepairRegistration,
      ) => Promise<void>;
    } = {},
  ) {
    this.binding = binding;
    this.createId = createId;
    this.beforeCreateStage = options.beforeCreateStage;
    this.beforeCreateRepair = options.beforeCreateRepair;
    for (const key of [
      "mkdir",
      "removeTree",
      "moveDirectory",
      "readText",
      "writeTextAtomic",
      "inspectFile",
    ] as const)
      if (typeof binding?.[key] !== "function")
        throw Error(`Missing native file capability: ${key}`);
  }
  private installed(namespace: string, id: string) {
    if (!/^sha256:[a-f0-9]{64}$/.test(id))
      throw Error("Invalid artifact identity");
    return `installed/${safePath(namespace)}/${id.slice(7)}`;
  }
  async createStage(namespace: string, _id: string) {
    safePath(namespace);
    const id = this.createId();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))
      throw Error("Invalid staging id");
    const stage = `staging/modules-${id}`;
    await this.beforeCreateStage?.(namespace, stage);
    await this.binding.mkdir(stage);
    return stage;
  }
  async fileHandle(stage: string, file: string) {
    return `${safePath(stage)}/${safePath(file)}`;
  }
  async inspectFile(handle: string) {
    const result = await this.binding.inspectFile(safePath(handle));
    if (
      !Number.isSafeInteger(result.size) ||
      result.size < 0 ||
      !/^[a-f0-9]{64}$/.test(result.sha256)
    )
      throw Error("Invalid native file inspection");
    return result;
  }
  async verifyInventory(
    handle: string,
    artifact: SignedArtifact,
  ): Promise<void> {
    if (!(await matchesInventory(this.binding, handle, artifact)))
      throw Error("Local artifact inventory corrupted");
  }
  async writeManifest(stage: string, artifact: SignedArtifact) {
    const text = JSON.stringify(artifact);
    if (text.length > 524288) throw Error("Manifest metadata limit");
    await this.binding.writeTextAtomic(
      `${safePath(stage)}/signed-artifact.json`,
      text,
    );
  }
  async commitStage(stage: string, namespace: string, id: string) {
    const installed = this.installed(namespace, id);
    await commitRepair(
      this.binding,
      stage,
      installed,
      this.createId,
      this.beforeCreateRepair
        ? (registration) => this.beforeCreateRepair!(namespace, registration)
        : undefined,
    );
    return installed;
  }
  async recoverTransactions() {
    await recoverRepairs(this.binding);
  }
  async withExclusiveLock<T>(work: () => Promise<T>): Promise<T> {
    if (
      typeof this.binding.acquireModuleLock !== "function" ||
      typeof this.binding.releaseModuleLock !== "function"
    )
      throw Error("Native OS module lock unavailable");
    const token = await this.binding.acquireModuleLock(
      "foundation-modules",
      30000,
    );
    if (typeof token !== "string" || !token)
      throw Error("Invalid native lock token");
    try {
      return await work();
    } finally {
      await this.binding.releaseModuleLock(token);
    }
  }
  async removeStage(stage: string) {
    if (!stage.startsWith("staging/"))
      throw Error("Only staging can be removed");
    await this.binding.removeTree(safePath(stage));
  }
  async readManifest(installed: string): Promise<SignedArtifact> {
    const text = await this.binding.readText(
      `${safePath(installed)}/signed-artifact.json`,
    );
    if (text === null || text.length > 524288)
      throw Error("Missing or oversized signed metadata");
    return JSON.parse(text);
  }
  async installedHandle(namespace: string, id: string) {
    return this.installed(namespace, id);
  }
  async readPointer(namespace: string): Promise<Pointer | null> {
    const text = await this.binding.readText(
      `pointers/${safePath(namespace)}/active.json`,
    );
    if (text === null) return null;
    if (text.length > 65536) throw Error("Oversized pointer");
    const pointer: Pointer = JSON.parse(text);
    if (
      !Number.isSafeInteger(pointer.generation) ||
      pointer.generation < 0 ||
      ["current", "previous", "candidate", "launching"].some((key) => {
        const id = pointer[key as keyof Pointer];
        return (
          id !== null &&
          (typeof id !== "string" || !/^sha256:[a-f0-9]{64}$/.test(id))
        );
      })
    )
      throw Error("Invalid pointer");
    return validatePointer(pointer);
  }
  async writePointerAtomic(namespace: string, pointer: Pointer) {
    await this.binding.writeTextAtomic(
      `pointers/${safePath(namespace)}/active.json`,
      JSON.stringify(pointer),
    );
  }
}
