// index.d.mts
export * from "./shared.mjs";
export * from "./config.mjs";

// shared.d.mts
export declare const CORE_SHARED_VERSION: "0.1.0-next.0";
export interface CoreShareIdentity {
  name: "@foundation/core";
  version: "0.1.0-next.0";
  entry: string;
  manifestPath: string;
}
export interface SharedDependency {
  singleton: true;
  eager: boolean;
  requiredVersion: string;
  strictVersion?: true;
  import?: string | false;
  version?: string;
}
export interface FederationShared {
  react: SharedDependency;
  "react-native": SharedDependency;
  "@foundation/core": SharedDependency;
}
export declare function readCoreShareIdentity(
  context: string,
): CoreShareIdentity;
export declare function createFederationShared(options: {
  remote: boolean;
  context: string;
}): FederationShared;

// config.d.mts
export interface FederationConfigOptions {
  context: string;
  role: "host" | "remote";
  name: string;
  entry: string;
  mode: "production" | "development";
  platform: "android" | "ios";
  output: {
    path?: string;
    publicPath?: string;
    uniqueName?: string;
    [key: string]: unknown;
  };
  exposes?: Record<string, string>;
  remotes?: Record<string, string>;
  filename?: string;
  resolve?: Record<string, unknown>;
  runtimePlugins?: string[];
  beforePlugins?: unknown[];
  plugins?: unknown[];
}
export interface FederationConfig {
  mode: "production" | "development";
  context: string;
  entry: string;
  resolve: Record<string, unknown>;
  output: FederationConfigOptions["output"];
  module: { rules: unknown[] };
  plugins: unknown[];
}
/** Synchronous. Optional mobile build peers are resolved/validated from context on each invocation. */
export declare function createFederationConfig(
  options: FederationConfigOptions,
): FederationConfig;

// runtime-plugin.d.cts
declare function moduleFallback(): {
  name: "foundation-module-fallback";
  errorLoadRemote(context: {
    id: string;
    lifecycle: string;
    from?: string;
  }):
    | { __esModule: true; default: () => unknown }
    | (() => { __esModule: true; default: () => unknown })
    | undefined;
};
export = moduleFallback;
