import type { ArtifactManifest } from './artifact-manifest.mjs';
/** Run after general manifest validation; no new stored fields or identity. */
export function assertPlatformArtifactPaths(manifest: ArtifactManifest): void;
