import type {
  ArtifactManifest,
  HostCompatibility,
} from "@foundation/module-contracts";
export type { ArtifactManifest, HostCompatibility };
export type Signature = {
  algorithm: "ecdsa-p256-sha256";
  keyId: string;
  value: string;
};
export type SignedArtifact = {
  manifest: ArtifactManifest;
  signature: Signature;
};
export type Pointer = {
  generation: number;
  current: string | null;
  previous: string | null;
  candidate: string | null;
  launching: string | null;
  failures?: Record<string, number>;
  blocked?: string[];
  launchStartedAt?: number | undefined;
};
export function validatePointer(input: unknown): Pointer {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("Invalid pointer");
  const pointer = input as Pointer;
  const id = (value: unknown) =>
    typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
  if (
    !Number.isSafeInteger(pointer.generation) ||
    pointer.generation < 0 ||
    [
      pointer.current,
      pointer.previous,
      pointer.candidate,
      pointer.launching,
    ].some((value) => value !== null && !id(value))
  )
    throw Error("Invalid pointer");
  if (pointer.failures !== undefined) {
    if (
      !pointer.failures ||
      typeof pointer.failures !== "object" ||
      Array.isArray(pointer.failures) ||
      Object.entries(pointer.failures).some(
        ([key, count]) => !id(key) || !Number.isSafeInteger(count) || count < 0,
      )
    )
      throw Error("Invalid failure ledger");
  }
  if (
    pointer.blocked !== undefined &&
    (!Array.isArray(pointer.blocked) ||
      pointer.blocked.some((value) => !id(value)) ||
      new Set(pointer.blocked).size !== pointer.blocked.length)
  )
    throw Error("Invalid blocked artifacts");
  if (
    pointer.launchStartedAt !== undefined &&
    (!Number.isSafeInteger(pointer.launchStartedAt) ||
      pointer.launchStartedAt < 0)
  )
    throw Error("Invalid launch timestamp");
  return pointer;
}
export interface ModuleStorage {
  withExclusiveLock<T>(work: () => Promise<T>): Promise<T>;
  recoverTransactions(): Promise<void>;
  createStage(namespace: string, artifactId: string): Promise<string>;
  fileHandle(stage: string, path: string): Promise<string>;
  inspectFile(handle: string): Promise<{ size: number; sha256: string }>;
  verifyInventory(handle: string, artifact: SignedArtifact): Promise<void>;
  writeManifest(stage: string, artifact: SignedArtifact): Promise<void>;
  commitStage(
    stage: string,
    namespace: string,
    artifactId: string,
  ): Promise<string>;
  removeStage(stage: string): Promise<void>;
  readManifest(installed: string): Promise<SignedArtifact>;
  installedHandle(namespace: string, artifactId: string): Promise<string>;
  readPointer(namespace: string): Promise<Pointer | null>;
  writePointerAtomic(namespace: string, pointer: Pointer): Promise<void>;
}
export interface Downloader {
  download(request: {
    url: string;
    destinationHandle: string;
    expectedSize: number;
    signal: AbortSignal;
  }): Promise<void>;
}
export interface SignatureVerifier {
  verify(request: { payload: string; signature: Signature }): Promise<boolean>;
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          JSON.stringify(key) +
          ":" +
          canonicalJson((value as Record<string, unknown>)[key]),
      )
      .join(",")}}`;
  return JSON.stringify(value);
}
export function safePath(path: string): string {
  if (
    typeof path !== "string" ||
    !path ||
    /[\\%?#:\x00-\x1f]/.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw Error("Unsafe artifact path");
  return path;
}
export function moduleNamespace(
  moduleId: string,
  debugSessionId?: string,
): string {
  for (const item of [
    moduleId,
    ...(debugSessionId !== undefined ? [debugSessionId] : []),
  ])
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item))
      throw Error("Invalid namespace");
  return debugSessionId !== undefined
    ? `debug/${debugSessionId}/${moduleId}`
    : `release/${moduleId}`;
}
/** Validation is injected from the shared contract adapter, not bypassed on native. */
export type ManifestValidator = (
  manifest: unknown,
  host: HostCompatibility,
) => ArtifactManifest | Promise<ArtifactManifest>;
export class ModuleInstaller {
  private storage: ModuleStorage;
  private downloader: Downloader;
  private verifier: SignatureVerifier;
  private host: HostCompatibility;
  private validate: ManifestValidator;
  private crashThreshold: number;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(options: {
    storage: ModuleStorage;
    downloader: Downloader;
    verifier: SignatureVerifier;
    host: HostCompatibility;
    validate: ManifestValidator;
    crashThreshold?: number;
  }) {
    this.crashThreshold = options.crashThreshold ?? 3;
    if (
      !Number.isSafeInteger(this.crashThreshold) ||
      this.crashThreshold < 1 ||
      this.crashThreshold > 10
    )
      throw Error("Invalid crash threshold");
    this.storage = options.storage;
    this.downloader = options.downloader;
    this.verifier = options.verifier;
    this.host = options.host;
    this.validate = options.validate;
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() =>
      this.storage.withExclusiveLock(async () => {
        await this.storage.recoverTransactions();
        return work();
      }),
    );
    this.queue = result.catch(() => {});
    return result;
  }
  private async verified(artifact: SignedArtifact) {
    const manifest = await this.validate(artifact.manifest, this.host);
    if (
      artifact.signature.algorithm !== "ecdsa-p256-sha256" ||
      !(await this.verifier.verify({
        payload: canonicalJson(manifest),
        signature: artifact.signature,
      }))
    )
      throw Error("Artifact signature rejected");
    return manifest;
  }
  private async pointer(namespace: string): Promise<Pointer> {
    return (
      (await this.storage.readPointer(namespace)) ?? {
        generation: 0,
        current: null,
        previous: null,
        candidate: null,
        launching: null,
      }
    );
  }
  async install(
    artifact: SignedArtifact,
    baseUrl: string,
    options: { signal: AbortSignal; debugSessionId?: string },
  ): Promise<string> {
    return (await this.installContent(artifact, baseUrl, options, false))
      .namespace;
  }
  /** Install immutable shared content without reading or updating module activation pointers. */
  async installDetached(
    artifact: SignedArtifact,
    baseUrl: string,
    options: { signal: AbortSignal },
  ): Promise<{ namespace: string; handle: string; artifact: SignedArtifact }> {
    return this.installContent(
      artifact,
      baseUrl,
      { signal: options.signal },
      true,
    );
  }
  private async installContent(
    artifact: SignedArtifact,
    baseUrl: string,
    options: { signal: AbortSignal; debugSessionId?: string },
    detached: boolean,
  ): Promise<{ namespace: string; handle: string; artifact: SignedArtifact }> {
    // Snapshot mutable caller objects before awaiting signatures/downloads.
    const snapshot: SignedArtifact = JSON.parse(JSON.stringify(artifact));
    const { signal, debugSessionId } = options;
    return this.serial(async () => {
      const check = () => {
        if (signal.aborted) throw Error("Installation cancelled");
      };
      check();
      const manifest = await this.verified(snapshot);
      check();
      const namespace = moduleNamespace(manifest.moduleId, debugSessionId);
      if (!detached && (await this.pointer(namespace)).launching)
        throw Error("A launch is awaiting health confirmation");
      const url = new URL(baseUrl);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !url.pathname.endsWith("/")
      )
        throw Error("Invalid artifact base URL");
      const stage = await this.storage.createStage(
        namespace,
        manifest.artifactId,
      );
      let committed = false;
      try {
        for (const file of manifest.files) {
          check();
          const path = safePath(file.path);
          const handle = await this.storage.fileHandle(stage, path);
          await this.downloader.download({
            url: new URL(path.split("/").map(encodeURIComponent).join("/"), url)
              .href,
            destinationHandle: handle,
            expectedSize: file.size,
            signal,
          });
          check();
          const actual = await this.storage.inspectFile(handle);
          if (actual.size !== file.size || actual.sha256 !== file.sha256)
            throw Error(`Artifact file verification failed: ${path}`);
        }
        check();
        await this.storage.writeManifest(stage, snapshot);
        check();
        await this.storage.commitStage(stage, namespace, manifest.artifactId);
        committed = true;
        await this.local(namespace, manifest.artifactId);
        check();
        if (!detached) {
          const pointer = await this.pointer(namespace);
          if (pointer.launching)
            throw Error("A launch is awaiting health confirmation");
          await this.storage.writePointerAtomic(namespace, {
            ...pointer,
            generation: pointer.generation + 1,
            candidate: manifest.artifactId,
          });
        }
        return {
          namespace,
          handle: await this.storage.installedHandle(
            namespace,
            manifest.artifactId,
          ),
          artifact: snapshot,
        };
      } finally {
        if (!committed) await this.storage.removeStage(stage);
      }
    });
  }
  private async local(
    namespace: string,
    id: string,
  ): Promise<{ manifest: ArtifactManifest; handle: string }> {
    const handle = await this.storage.installedHandle(namespace, id);
    const artifact = await this.storage.readManifest(handle);
    const manifest = await this.verified(artifact);
    if (manifest.artifactId !== id)
      throw Error("Local artifact identity mismatch");
    await this.storage.verifyInventory(handle, artifact);
    return { manifest, handle };
  }
  private failed(pointer: Pointer, artifactId: string): Pointer {
    const failures = {
      ...pointer.failures,
      [artifactId]: (pointer.failures?.[artifactId] ?? 0) + 1,
    };
    const blocked = new Set(pointer.blocked ?? []);
    if (failures[artifactId]! >= this.crashThreshold) blocked.add(artifactId);
    return {
      ...pointer,
      generation: pointer.generation + 1,
      launching: null,
      launchStartedAt: undefined,
      candidate: pointer.candidate === artifactId ? null : pointer.candidate,
      failures,
      blocked: [...blocked],
    };
  }
  /** Persist intent for every launch. No pointer failure may fall through to code execution. */
  beginLaunch(namespace: string): Promise<{
    artifactId: string;
    entryHandle: string;
    manifest: ArtifactManifest;
    launchGeneration: number;
  } | null> {
    return this.serial(async () => {
      safePath(namespace);
      let pointer = await this.pointer(namespace);
      if (pointer.launching) {
        pointer = this.failed(pointer, pointer.launching);
        await this.storage.writePointerAtomic(namespace, pointer);
      }
      const candidates = [
        pointer.candidate,
        pointer.current,
        pointer.previous,
      ].filter(
        (id, index, all): id is string =>
          !!id &&
          all.indexOf(id) === index &&
          !(pointer.blocked ?? []).includes(id),
      );
      let failure: unknown;
      for (const id of candidates) {
        let local: { manifest: ArtifactManifest; handle: string };
        try {
          local = await this.local(namespace, id);
        } catch (error) {
          failure = error;
          continue;
        }
        // Persistence deliberately outside the validation catch; failure means no execution.
        pointer = {
          ...pointer,
          generation: pointer.generation + 1,
          launching: id,
          launchStartedAt: Date.now(),
          ...(id === pointer.candidate ? {} : { candidate: null }),
        };
        await this.storage.writePointerAtomic(namespace, pointer);
        return {
          artifactId: id,
          entryHandle: await this.storage.fileHandle(
            local.handle,
            local.manifest.entry,
          ),
          manifest: local.manifest,
          launchGeneration: pointer.generation,
        };
      }
      if (failure) throw failure;
      return null;
    });
  }
  markHealthy(
    namespace: string,
    artifactId: string,
    launchGeneration: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<void> {
    return this.serial(async () => {
      const check = () => {
        if (options.signal?.aborted)
          throw Error("Health confirmation cancelled");
      };
      check();
      const pointer = await this.pointer(namespace);
      check();
      if (
        pointer.launching !== artifactId ||
        pointer.generation !== launchGeneration
      )
        throw Error("Stale health confirmation");
      await this.local(namespace, artifactId);
      check();
      // Once dispatched, the durable write is awaited for its real receipt;
      // aborting a JS signal cannot withdraw a native write already in flight.
      await this.storage.writePointerAtomic(namespace, {
        ...pointer,
        generation: pointer.generation + 1,
        current: artifactId,
        previous:
          pointer.current === artifactId ? pointer.previous : pointer.current,
        candidate: null,
        launching: null,
        launchStartedAt: undefined,
        failures: { ...pointer.failures, [artifactId]: 0 },
        blocked: (pointer.blocked ?? []).filter((id) => id !== artifactId),
      });
    });
  }
  /** Cancel a module-only pending launch without recording artifact failure or health. */
  cancelLaunch(
    namespace: string,
    artifactId: string,
    launchGeneration: number,
  ): Promise<void> {
    return this.serial(async () => {
      safePath(namespace);
      if (
        !/^sha256:[a-f0-9]{64}$/.test(artifactId) ||
        !Number.isSafeInteger(launchGeneration) ||
        launchGeneration < 1
      )
        throw Error("Invalid cancellation ticket");
      const pointer = await this.pointer(namespace);
      if (
        pointer.launching !== artifactId ||
        pointer.generation !== launchGeneration
      )
        throw Error("Stale launch cancellation");
      if (pointer.generation >= Number.MAX_SAFE_INTEGER)
        throw Error("Launch generation exhausted");
      await this.storage.writePointerAtomic(namespace, {
        ...pointer,
        generation: pointer.generation + 1,
        launching: null,
        launchStartedAt: undefined,
      });
    });
  }
  recordLaunchFailure(
    namespace: string,
    artifactId: string,
    launchGeneration: number,
  ): Promise<void> {
    return this.serial(async () => {
      const pointer = await this.pointer(namespace);
      if (
        pointer.launching !== artifactId ||
        pointer.generation !== launchGeneration
      )
        throw Error("Stale failure report");
      await this.storage.writePointerAtomic(
        namespace,
        this.failed(pointer, artifactId),
      );
    });
  }
  resetFailure(namespace: string, artifactId: string): Promise<void> {
    return this.serial(async () => {
      const pointer = await this.pointer(namespace);
      if (pointer.launching) throw Error("Launch in progress");
      await this.local(namespace, artifactId);
      await this.storage.writePointerAtomic(namespace, {
        ...pointer,
        generation: pointer.generation + 1,
        failures: { ...pointer.failures, [artifactId]: 0 },
        blocked: (pointer.blocked ?? []).filter((id) => id !== artifactId),
      });
    });
  }
  rollback(namespace: string): Promise<void> {
    return this.serial(async () => {
      const p = await this.pointer(namespace);
      if (p.candidate || p.launching) {
        await this.storage.writePointerAtomic(namespace, {
          ...p,
          generation: p.generation + 1,
          candidate: null,
          launching: null,
          launchStartedAt: undefined,
        });
        return;
      }
      if (!p.previous) throw Error("No previous healthy release");
      await this.local(namespace, p.previous);
      await this.storage.writePointerAtomic(namespace, {
        ...p,
        generation: p.generation + 1,
        current: p.previous,
        previous: p.current,
        candidate: null,
        launching: null,
        launchStartedAt: undefined,
      });
    });
  }
}
