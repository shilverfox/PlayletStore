import {
  ModuleInstaller,
  canonicalJson,
  safePath,
} from "@foundation/module-runtime";
import type {
  ModuleStorage,
  SignatureVerifier,
  ManifestValidator,
  HostCompatibility,
  SignedArtifact,
  Downloader,
} from "@foundation/module-runtime";
import { createNativeDownloader } from "@foundation/native-network";
import type { NativeDownloadBinding } from "@foundation/native-network";
import type { NetworkOwner } from "@foundation/native-network";
import type { RuntimeOptions } from "./index.ts";
export type ReleaseDownloadContext = Readonly<{
  moduleId: string;
  artifactId: string;
  /** Full signed inventory for native authorization before an artifact exists on disk. */
  signedArtifact: SignedArtifact;
  file: Readonly<SignedArtifact["manifest"]["files"][number]>;
  grant: Readonly<{
    url: string;
    headers: Readonly<{ Authorization: string }>;
  }>;
  signal: AbortSignal;
}>;
export type ReleaseFileDownloader = Downloader & { dispose(): Promise<void> };
export type ReleaseDownloaderFactory = (
  context: ReleaseDownloadContext,
) => ReleaseFileDownloader | Promise<ReleaseFileDownloader>;
export type NativeReleaseInstallerOptions = {
  host: HostCompatibility;
  storage: ModuleStorage;
  verifier: SignatureVerifier;
  validate: ManifestValidator;
} & (
  | {
      nativeDownloadBinding: NativeDownloadBinding;
      owner: () => NetworkOwner;
      createDownloader?: never;
    }
  | {
      /** A controlled native transfer/stage adapter owned by the actual Host.
       * No legacy transport is used if this factory rejects or is cancelled. */
      createDownloader: ReleaseDownloaderFactory;
      nativeDownloadBinding?: never;
      owner?: never;
    }
);
function frozenJson<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) frozenJson(child);
    Object.freeze(value);
  }
  return value;
}
export function createNativeReleaseInstaller(
  options: NativeReleaseInstallerOptions,
) {
  const controlled = typeof options.createDownloader === "function";
  if (
    (Object.hasOwn(options, "createDownloader") && !controlled) ||
    (controlled &&
      (options.nativeDownloadBinding !== undefined ||
        options.owner !== undefined)) ||
    (!controlled &&
      (!options.nativeDownloadBinding || typeof options.owner !== "function"))
  )
    throw Error("Release downloader configuration invalid");
  const createDownloader: ReleaseDownloaderFactory = controlled
    ? options.createDownloader!
    : ({ grant }) =>
        createNativeDownloader(options.nativeDownloadBinding!, {
          owner: options.owner!,
          headers: () => grant.headers,
        });
  let disposed = false;
  const active = new Set<AbortController>();
  const pending = new Set<Promise<void>>();
  function check() {
    if (disposed) throw Error("Release installer disposed");
  }
  const installArtifact: RuntimeOptions["installArtifact"] = (
    input,
    context,
  ) => {
    check();
    const artifact: SignedArtifact = JSON.parse(JSON.stringify(input));
    const controller = new AbortController();
    active.add(controller);
    const abort = () => controller.abort();
    context.signal.addEventListener("abort", abort, { once: true });
    if (context.signal.aborted) abort();
    const work = (async () => {
      const base = `https://foundation-release-download.invalid/${encodeURIComponent(artifact.manifest.artifactId)}/`;
      const inventory = new Map(
        artifact.manifest.files.map((file) => [
          new URL(
            safePath(file.path).split("/").map(encodeURIComponent).join("/"),
            base,
          ).href,
          file,
        ]),
      );
      const manager = new ModuleInstaller({
        ...options,
        downloader: {
          async download(request) {
            const file = inventory.get(request.url);
            if (!file || file.size !== request.expectedSize)
              throw Error("Download outside signed inventory");
            // Resolve a fresh short-lived grant per file; each native adapter owns only this immutable header snapshot.
            check();
            if (controller.signal.aborted)
              throw Error("Release download cancelled");
            const grant = context.request(file.path);
            const capturedGrant = Object.freeze({
              url: grant.url,
              headers: Object.freeze({
                Authorization: grant.headers.Authorization,
              }),
            });
            const native = await createDownloader(
              Object.freeze({
                moduleId: artifact.manifest.moduleId,
                artifactId: artifact.manifest.artifactId,
                signedArtifact: frozenJson(
                  JSON.parse(JSON.stringify(artifact)),
                ),
                file: Object.freeze({ ...file }),
                grant: capturedGrant,
                signal: controller.signal,
              }),
            );
            if (
              !native ||
              typeof native.download !== "function" ||
              typeof native.dispose !== "function"
            ) {
              if (typeof native?.dispose === "function") await native.dispose();
              throw Error("Release downloader capability invalid");
            }
            try {
              check();
              if (controller.signal.aborted)
                throw Error("Release download cancelled");
              await native.download({ ...request, url: capturedGrant.url });
            } finally {
              await native.dispose();
            }
          },
        },
      });
      await manager.installDetached(artifact, base, {
        signal: controller.signal,
      });
    })().finally(() => {
      active.delete(controller);
      context.signal.removeEventListener("abort", abort);
      pending.delete(work);
    });
    pending.add(work);
    return work;
  };
  const verifyInstalled: RuntimeOptions["verifyInstalled"] = async (input) => {
    check();
    const artifact: SignedArtifact = JSON.parse(JSON.stringify(input));
    await options.storage.withExclusiveLock(async () => {
      check();
      await options.storage.recoverTransactions();
      const manifest = await options.validate(artifact.manifest, options.host);
      if (
        (await options.verifier.verify({
          payload: canonicalJson(manifest),
          signature: artifact.signature,
        })) !== true
      )
        throw Error("Artifact signature rejected");
      const handle = await options.storage.installedHandle(
        "release/" + safePath(manifest.moduleId),
        manifest.artifactId,
      );
      const stored = await options.storage.readManifest(handle);
      if (canonicalJson(stored) !== canonicalJson(artifact))
        throw Error("Installed signed metadata differs");
      await options.storage.verifyInventory(handle, artifact);
      check();
    });
  };
  let disposal: Promise<void> | undefined;
  return {
    installArtifact,
    verifyInstalled,
    dispose(): Promise<void> {
      if (!disposal) {
        disposed = true;
        for (const task of active) task.abort();
        disposal = Promise.allSettled([...pending]).then(() => {});
      }
      return disposal;
    },
  };
}
