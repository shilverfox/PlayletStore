import { BUCKET_SPACE, compareVersions, computeBucket } from "./hashing.ts";
import type {
  AudienceRule,
  ExperimentAssignment,
  ExperimentContext,
  ExperimentDefinition,
  ExperimentEngineOptions,
  ExperimentExposureEvent,
  ExperimentExposureListener,
  ExperimentVariant,
} from "./types.ts";

function clonePayload(payload?: Record<string, unknown>): Record<string, unknown> {
  return payload ? { ...payload } : {};
}

function cloneDefinition(def: ExperimentDefinition): ExperimentDefinition {
  const cloned: ExperimentDefinition = {
    key: def.key,
    layerKey: def.layerKey,
    salt: def.salt,
    enabled: def.enabled,
    trafficPercent: def.trafficPercent,
    variants: def.variants.map((variant) => {
      const clonedVariant: ExperimentVariant = {
        key: variant.key,
        weight: variant.weight,
      };
      if (variant.payload !== undefined) {
        clonedVariant.payload = { ...variant.payload };
      }
      return clonedVariant;
    }),
    defaultVariantKey: def.defaultVariantKey,
  };

  if (def.audience !== undefined) {
    const audience: AudienceRule = {};
    if (def.audience.tiers !== undefined) {
      audience.tiers = [...def.audience.tiers];
    }
    if (def.audience.platforms !== undefined) {
      audience.platforms = [...def.audience.platforms];
    }
    if (def.audience.minAppVersion !== undefined) {
      audience.minAppVersion = def.audience.minAppVersion;
    }
    cloned.audience = audience;
  }

  return cloned;
}

function validateDefinition(def: ExperimentDefinition): void {
  if (!def.key || def.key.trim().length === 0) {
    throw new Error("ExperimentDefinition.key must be a non-empty string");
  }
  if (def.trafficPercent < 0 || def.trafficPercent > 100 || Number.isNaN(def.trafficPercent)) {
    throw new Error(
      `Experiment "${def.key}" trafficPercent must be within [0, 100], got ${def.trafficPercent}`,
    );
  }

  let totalWeight = 0;
  for (const variant of def.variants) {
    if (variant.weight < 0 || Number.isNaN(variant.weight)) {
      throw new Error(
        `Experiment "${def.key}" variant "${variant.key}" weight must be >= 0, got ${variant.weight}`,
      );
    }
    totalWeight += variant.weight;
  }
  if (totalWeight > BUCKET_SPACE) {
    throw new Error(
      `Experiment "${def.key}" variant weights sum to ${totalWeight}, exceeding maximum ${BUCKET_SPACE}`,
    );
  }
}

function matchesAudience(rule: AudienceRule | undefined, context: ExperimentContext): boolean {
  if (!rule) {
    return true;
  }
  if (rule.tiers !== undefined && rule.tiers.length > 0) {
    if (context.tier === undefined || !rule.tiers.includes(context.tier)) {
      return false;
    }
  }
  if (rule.platforms !== undefined && rule.platforms.length > 0) {
    if (context.platform === undefined || !rule.platforms.includes(context.platform)) {
      return false;
    }
  }
  if (rule.minAppVersion !== undefined && rule.minAppVersion.length > 0) {
    if (
      context.appVersion === undefined ||
      compareVersions(context.appVersion, rule.minAppVersion) < 0
    ) {
      return false;
    }
  }
  return true;
}

function resolveTimestamp(now?: () => Date | string | number): string {
  if (!now) {
    return new Date().toISOString();
  }
  const value = now();
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number") {
    return new Date(value).toISOString();
  }
  return value;
}

export class ExperimentEngine {
  private definitions = new Map<string, ExperimentDefinition>();
  private overrides = new Map<string, string>();
  private exposedKeys = new Set<string>();
  private currentSessionEpoch: number;
  private onExposure?: ExperimentExposureListener;
  private now?: () => Date | string | number;

  constructor(options: ExperimentEngineOptions = {}) {
    this.currentSessionEpoch = options.initialSessionEpoch ?? 0;
    if (options.onExposure !== undefined) {
      this.onExposure = options.onExposure;
    }
    if (options.now !== undefined) {
      this.now = options.now;
    }
    if (options.definitions) {
      this.updateDefinitions(options.definitions);
    }
  }

  /**
   * Hot-reloads experiment definitions (e.g., from @foundation/config).
   */
  updateDefinitions(defs: readonly ExperimentDefinition[]): void {
    const nextMap = new Map<string, ExperimentDefinition>();
    for (const def of defs) {
      validateDefinition(def);
      nextMap.set(def.key, cloneDefinition(def));
    }
    this.definitions = nextMap;
  }

  getDefinition(experimentKey: string): ExperimentDefinition | undefined {
    const def = this.definitions.get(experimentKey);
    return def ? cloneDefinition(def) : undefined;
  }

  listDefinitions(): ExperimentDefinition[] {
    return Array.from(this.definitions.values(), (def) => cloneDefinition(def));
  }

  /**
   * Forces a specific variant for QA testing. Evaluated before enabled/audience/bucketing.
   */
  setOverride(experimentKey: string, variantKey: string): void {
    this.overrides.set(experimentKey, variantKey);
  }

  clearOverride(experimentKey: string): void {
    this.overrides.delete(experimentKey);
  }

  clearOverrides(): void {
    this.overrides.clear();
  }

  getOverrides(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of this.overrides.entries()) {
      result[key] = value;
    }
    return result;
  }

  getSessionEpoch(): number {
    return this.currentSessionEpoch;
  }

  /**
   * Clears exposure deduplication state when switching users so the next user gets
   * clean exposure tracking with zero cross-account leakage.
   */
  resetForUserSwitch(nextEpoch: number): void {
    this.exposedKeys.clear();
    this.currentSessionEpoch = nextEpoch;
  }

  evaluate(experimentKey: string, context: ExperimentContext): ExperimentAssignment {
    const def = this.definitions.get(experimentKey);
    if (!def) {
      return {
        experimentKey,
        layerKey: "",
        variantKey: "",
        payload: {},
        bucket: -1,
        inExperiment: false,
        source: "default",
      };
    }

    const findPayload = (variantKey: string): Record<string, unknown> => {
      const matched = def.variants.find((variant) => variant.key === variantKey);
      return clonePayload(matched?.payload);
    };

    // 1. QA override takes highest precedence
    const overrideVariantKey = this.overrides.get(experimentKey);
    if (overrideVariantKey !== undefined) {
      const bucket = computeBucket(def.salt, def.layerKey, context.unitId);
      return {
        experimentKey: def.key,
        layerKey: def.layerKey,
        variantKey: overrideVariantKey,
        payload: findPayload(overrideVariantKey),
        bucket,
        inExperiment: true,
        source: "override",
      };
    }

    // 2. Enabled flag check
    if (!def.enabled) {
      return {
        experimentKey: def.key,
        layerKey: def.layerKey,
        variantKey: def.defaultVariantKey,
        payload: findPayload(def.defaultVariantKey),
        bucket: -1,
        inExperiment: false,
        source: "disabled",
      };
    }

    // 3. Audience targeting check
    if (!matchesAudience(def.audience, context)) {
      return {
        experimentKey: def.key,
        layerKey: def.layerKey,
        variantKey: def.defaultVariantKey,
        payload: findPayload(def.defaultVariantKey),
        bucket: -1,
        inExperiment: false,
        source: "audience_mismatch",
      };
    }

    // 4. Deterministic orthogonal-layer bucketing
    const bucket = computeBucket(def.salt, def.layerKey, context.unitId);
    const trafficLimit = Math.round(def.trafficPercent * 100);
    if (trafficLimit <= 0 || bucket >= trafficLimit) {
      return {
        experimentKey: def.key,
        layerKey: def.layerKey,
        variantKey: def.defaultVariantKey,
        payload: findPayload(def.defaultVariantKey),
        bucket,
        inExperiment: false,
        source: "default",
      };
    }

    // 5. Cumulative weight variant selection within eligible traffic
    const variantSlot =
      trafficLimit === BUCKET_SPACE
        ? bucket
        : Math.floor((bucket * BUCKET_SPACE) / trafficLimit);

    let cumulative = 0;
    let selectedVariant: ExperimentVariant | undefined;
    for (const variant of def.variants) {
      cumulative += variant.weight;
      if (variantSlot < cumulative) {
        selectedVariant = variant;
        break;
      }
    }

    if (!selectedVariant) {
      return {
        experimentKey: def.key,
        layerKey: def.layerKey,
        variantKey: def.defaultVariantKey,
        payload: findPayload(def.defaultVariantKey),
        bucket,
        inExperiment: false,
        source: "default",
      };
    }

    // 6. Deduplicated exposure reporting per (sessionEpoch, experimentKey)
    this.emitExposureOnce(def, selectedVariant.key, context);

    return {
      experimentKey: def.key,
      layerKey: def.layerKey,
      variantKey: selectedVariant.key,
      payload: clonePayload(selectedVariant.payload),
      bucket,
      inExperiment: true,
      source: "bucket",
    };
  }

  private emitExposureOnce(
    def: ExperimentDefinition,
    variantKey: string,
    context: ExperimentContext,
  ): void {
    if (!this.onExposure) {
      return;
    }
    const dedupeKey = `${context.sessionEpoch}:${def.key}`;
    if (this.exposedKeys.has(dedupeKey)) {
      return;
    }
    this.exposedKeys.add(dedupeKey);

    const event: ExperimentExposureEvent = {
      experimentKey: def.key,
      layerKey: def.layerKey,
      variantKey,
      unitId: context.unitId,
      sessionEpoch: context.sessionEpoch,
      timestamp: resolveTimestamp(this.now),
    };
    if (context.userId !== undefined) {
      event.userId = context.userId;
    }

    this.onExposure(event);
  }
}
