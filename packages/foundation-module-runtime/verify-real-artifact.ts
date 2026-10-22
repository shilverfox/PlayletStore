import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { generateKeyPairSync, sign } from "node:crypto";
import { ModuleInstaller, canonicalJson } from "./src/index.ts";
import type { ArtifactManifest } from "./src/index.ts";
import {
  NodeModuleStorage,
  NodeDownloader,
  nodeManifestValidator,
  nodeSignatureVerifier,
} from "./src/node.ts";
const results = [];
for (const directory of process.argv.slice(2)) {
  const source = path.resolve(directory);
  const manifest: ArtifactManifest = JSON.parse(
    await fs.readFile(path.join(source, "foundation-manifest.json"), "utf8"),
  );
  const root = await fs.mkdtemp(path.join(tmpdir(), "foundation-real-"));
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const storage = new NodeModuleStorage(root);
  const server = createServer(async (req, res) => {
    try {
      const relative = decodeURIComponent((req.url ?? "/").slice(1));
      if (!manifest.files.some((file) => file.path === relative))
        throw Error("not listed");
      res.end(await fs.readFile(path.join(source, relative)));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const installer = new ModuleInstaller({
      storage,
      downloader: new NodeDownloader(storage),
      host: {
        ...manifest,
        sdkVersion: "1.0.0",
        modules: manifest.dependencies,
      },
      validate: nodeManifestValidator,
      verifier: nodeSignatureVerifier({
        local: publicKey.export({ type: "spki", format: "pem" }).toString(),
      }),
    });
    const signed = {
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256" as const,
        keyId: "local",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          privateKey,
        ).toString("base64"),
      },
    };
    const namespace = await installer.install(
      signed,
      `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
      { signal: new AbortController().signal },
    );
    await installer.beginLaunch(namespace);
    await installer.markHealthy(
      namespace,
      manifest.artifactId,
      (await storage.readPointer(namespace))!.generation,
    );
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const offline = await installer.beginLaunch(namespace);
    results.push({
      source,
      platform: manifest.platform,
      moduleId: manifest.moduleId,
      files: manifest.files.length,
      bytes: manifest.files.reduce((sum, file) => sum + file.size, 0),
      offlineArtifactId: offline?.artifactId,
      status: "verified-disk-install-not-executed",
    });
  } finally {
    server.closeAllConnections();
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(results, null, 2));
