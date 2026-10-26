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
