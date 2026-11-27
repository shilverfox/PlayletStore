export type {
  AudienceRule,
  ExperimentAssignment,
  ExperimentAssignmentSource,
  ExperimentContext,
  ExperimentDefinition,
  ExperimentEngineOptions,
  ExperimentExposureEvent,
  ExperimentExposureListener,
  ExperimentVariant,
} from "./types.ts";

export { BUCKET_SPACE, compareVersions, computeBucket } from "./hashing.ts";
export { ExperimentEngine } from "./engine.ts";
