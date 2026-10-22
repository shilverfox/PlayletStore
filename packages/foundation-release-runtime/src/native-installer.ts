import {
  ModuleInstaller,
  canonicalJson,
  safePath,
} from "../../foundation-module-runtime/src/index.ts";
import type {
  ModuleStorage,
  SignatureVerifier,
  ManifestValidator,
  HostCompatibility,
  SignedArtifact,
} from "../../foundation-module-runtime/src/index.ts";
import { createNativeDownloader } from "../../foundation-native-network/src/download.ts";
import type { NativeDownloadBinding } from "../../foundation-native-network/src/download.ts";
import type { NetworkOwner } from "../../foundation-native-network/src/index.ts";
import type { RuntimeOptions } from "./index.ts";
export function createNativeReleaseInstaller(options: {
  host: HostCompatibility;
  storage: ModuleStorage;
  verifier: SignatureVerifier;
  validate: ManifestValidator;
  nativeDownloadBinding: NativeDownloadBinding;
  owner: () => NetworkOwner;
}) {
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
            const grant = context.request(file.path);
            const headers = Object.freeze({ ...grant.headers });
            const native = createNativeDownloader(
              options.nativeDownloadBinding,
              { owner: options.owner, headers: () => headers },
            );
            try {
              await native.download({ ...request, url: grant.url });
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
