export interface ExperimentVariant {
  key: string;
  /** Weight in basis points (0..10000, i.e., 0.01% precision). Total weights across variants must be <= 10000. */
  weight: number;
  payload?: Record<string, unknown>;
}

export interface AudienceRule {
  tiers?: string[];
  platforms?: string[];
  minAppVersion?: string;
}

export interface ExperimentDefinition {
  key: string;
  layerKey: string;
  salt: string;
  enabled: boolean;
  /** Percentage of eligible traffic in [0, 100]. */
  trafficPercent: number;
  audience?: AudienceRule;
  variants: ExperimentVariant[];
  defaultVariantKey: string;
}

export interface ExperimentContext {
  unitId: string;
  userId?: string;
  sessionEpoch: number;
  tier?: string;
  platform?: string;
  appVersion?: string;
}

export type ExperimentAssignmentSource =
  | "bucket"
  | "override"
  | "default"
  | "disabled"
  | "audience_mismatch";

export interface ExperimentAssignment {
  experimentKey: string;
  layerKey: string;
  variantKey: string;
  payload: Record<string, unknown>;
  bucket: number;
  inExperiment: boolean;
  source: ExperimentAssignmentSource;
}

export interface ExperimentExposureEvent {
  experimentKey: string;
  layerKey: string;
  variantKey: string;
  unitId: string;
  userId?: string;
  sessionEpoch: number;
  timestamp: string;
}

export type ExperimentExposureListener = (event: ExperimentExposureEvent) => void;

export interface ExperimentEngineOptions {
  definitions?: readonly ExperimentDefinition[];
  onExposure?: ExperimentExposureListener;
  now?: () => Date | string | number;
  initialSessionEpoch?: number;
}
