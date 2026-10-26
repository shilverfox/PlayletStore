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
