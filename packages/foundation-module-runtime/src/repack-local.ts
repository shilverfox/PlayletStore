import { safePath } from "./index.ts";
import type { ArtifactManifest } from "./index.ts";
export type LocalScriptLocator = { url: string; absolute: true; cache: false };
export type LocalResolver = (
  scriptId: string,
  caller?: string,
  referenceUrl?: string,
) => Promise<LocalScriptLocator | undefined>;
export interface RepackLocalBindings {
  scriptManager: {
    addResolver(
      resolver: LocalResolver,
      options: { key: string; priority: number },
    ): void;
  };
  federation: {
    registerPlugins(
      plugins: {
        name: string;
        fetch: (url: string, options?: RequestInit) => Promise<Response>;
      }[],
    ): void;
    registerRemotes(
      remotes: { name: string; entry: string }[],
      options: { force: boolean },
    ): void;
  };
  files: {
    readText(handle: string): Promise<string | null>;
    fileUrl(handle: string): Promise<string>;
  };
  hasExecutedRemote: (moduleId: string) => boolean;
  makeResponse?: (text: string) => Response;
  fetchRemote?: (url: string, options?: RequestInit) => Promise<Response>;
}
type Selection = {
  manifest: ArtifactManifest;
  directory: string;
  manifestUrl: string;
  baseUrl: string;
  sourceBase: string;
  manifestText: string;
  inventory: Set<string>;
};
/** Bind only artifacts returned by verified beginLaunch. Changing executed JS requires a fresh RN runtime. */
export class RepackLocalRuntime {
  private bindings: RepackLocalBindings;
  private modules = new Map<string, Selection>();
  private installed = false;
  constructor(bindings: RepackLocalBindings) {
    this.bindings = bindings;
  }
  private installHooks() {
    if (this.installed) return;
    this.bindings.federation.registerPlugins([
      {
        name: "foundation-local-artifacts",
        fetch: async (url, options) =>
          (await this.fetchManifest(url)) ??
          (this.bindings.fetchRemote ?? fetch)(url, options),
      },
    ]);
    this.bindings.scriptManager.addResolver(
      (id, caller, url) => this.resolve(id, caller, url),
      { key: "foundation-local-artifacts", priority: 10000 },
    );
    this.installed = true;
  }
  async bind(
    manifest: ArtifactManifest,
    installedDirectory: string,
  ): Promise<void> {
    if (
      manifest.bundleFormat !== "repack-federation-js" ||
      !manifest.federationManifest
    )
      throw Error("Re.Pack Federation artifact required");
    safePath(installedDirectory);
    const current = this.modules.get(manifest.moduleId);
    if (current) {
      if (
        current.manifest.artifactId === manifest.artifactId &&
        current.directory === installedDirectory
      )
        return;
      throw Error("RN runtime reload required to change local artifact");
    }
    if (this.bindings.hasExecutedRemote(manifest.moduleId))
      throw Error("RN runtime reload required: remote already executed");
    const text = await this.bindings.files.readText(
      `${installedDirectory}/${safePath(manifest.federationManifest)}`,
    );
    if (text === null || text.length > 1048576)
      throw Error("Missing or oversized local Federation manifest");
    const federation = JSON.parse(text);
    if (
      federation.name !== manifest.moduleId ||
      typeof federation.metaData?.remoteEntry?.name !== "string"
    )
      throw Error("Federation identity mismatch");
    const remoteEntry = safePath(
      `${federation.metaData.remoteEntry.path ?? ""}${federation.metaData.remoteEntry.name}`,
    );
    const inventory = new Set(
      manifest.files.map((file) => safePath(file.path)),
    );
    if (remoteEntry !== manifest.entry || !inventory.has(remoteEntry))
      throw Error("Federation entry outside inventory");
    const sourceBase = federation.metaData.publicPath;
    if (typeof sourceBase !== "string" || !sourceBase.endsWith("/"))
      throw Error("Federation publicPath must be explicit");
    const baseUrl = `https://foundation-local.invalid/${encodeURIComponent(manifest.moduleId)}/${encodeURIComponent(manifest.artifactId)}/`;
    const manifestUrl =
      baseUrl +
      manifest.federationManifest.split("/").map(encodeURIComponent).join("/");
    // Only the in-memory URL map changes. The signed file on disk remains intact.
    federation.metaData.publicPath = baseUrl;
    delete federation.metaData.getPublicPath;
    const selected = {
      manifest: JSON.parse(JSON.stringify(manifest)) as ArtifactManifest,
      directory: installedDirectory,
      manifestUrl,
      baseUrl,
      sourceBase,
      manifestText: JSON.stringify(federation),
      inventory,
    };
    this.installHooks();
    this.modules.set(manifest.moduleId, selected);
    try {
      this.bindings.federation.registerRemotes(
        [{ name: manifest.moduleId, entry: manifestUrl }],
        { force: true },
      );
    } catch (error) {
      this.modules.delete(manifest.moduleId);
      throw error;
    }
  }
  async fetchManifest(url: string): Promise<Response | undefined> {
    for (const selection of this.modules.values())
      if (url === selection.manifestUrl) {
        const response =
          this.bindings.makeResponse?.(selection.manifestText) ??
          new Response(selection.manifestText, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        if (!(response instanceof Response))
          throw Error("MF fetch hook requires native Response instance");
        return response;
      }
    if (url.startsWith("https://foundation-local.invalid/"))
      throw Error("Unregistered local manifest");
    return undefined;
  }
  async resolve(
    scriptId: string,
    caller?: string,
    referenceUrl?: string,
  ): Promise<LocalScriptLocator | undefined> {
    let selection =
      this.modules.get(caller ?? "") ?? this.modules.get(scriptId);
    if (!selection && referenceUrl) {
      const matching = [...this.modules.values()].filter(
        (candidate) =>
          referenceUrl.startsWith(candidate.baseUrl) ||
          referenceUrl.startsWith(candidate.sourceBase),
      );
      if (matching.length > 1) throw Error("Ambiguous local module reference");
      selection = matching[0];
    }
    if (!selection) {
      if (referenceUrl?.startsWith("https://foundation-local.invalid/"))
        throw Error("Unregistered local module");
      return undefined;
    }
    let relative: string;
    if (!referenceUrl) {
      if (scriptId !== selection.manifest.moduleId)
        throw Error("Local chunk reference URL required");
      relative = selection.manifest.entry;
    } else if (referenceUrl.startsWith("prefetch:///")) {
      // Re.Pack PrefetchPlugin creates a sentinel, not an external URL.
      const asset = referenceUrl.slice("prefetch:///".length);
      if (!asset) {
        if (caller !== undefined || scriptId !== selection.manifest.moduleId)
          throw Error(
            "Empty prefetch sentinel requires selected container identity",
          );
        relative = selection.manifest.entry;
      } else {
        relative = safePath(asset);
      }
    } else {
      const base = [selection.baseUrl, selection.sourceBase].find((candidate) =>
        referenceUrl.startsWith(candidate),
      );
      if (!base) {
        const sanitized = (value: string) => {
          try {
            const parsed = new URL(value);
            return `${parsed.protocol}//${parsed.hostname}${parsed.port ? ":" + parsed.port : ""}${parsed.pathname}`;
          } catch {
            return "invalid-url";
          }
        };
        throw Error(
          `Local module attempted external script: reference=${sanitized(referenceUrl)}; local=${sanitized(selection.baseUrl)}; source=${sanitized(selection.sourceBase)}`,
        );
      }
      relative = decodeURIComponent(referenceUrl.slice(base.length));
      safePath(relative);
    }
    if (!selection.inventory.has(relative))
      throw Error("Local script not in verified inventory");
    const url = await this.bindings.files.fileUrl(
      `${selection.directory}/${relative}`,
    );
    if (!url.startsWith("file:///") || new URL(url).search || new URL(url).hash)
      throw Error("Native fileUrl must return absolute file URL");
    return { url, absolute: true, cache: false };
  }
}
