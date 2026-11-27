import {
  buildLocaleFallbackChain,
  isRtlLocale,
  normalizeLocale,
} from "./locale.ts";
import type {
  I18nChangeEvent,
  I18nEngineOptions,
  I18nListener,
  LocaleDictionary,
  RemoteBundleApplyResult,
  RemoteLocaleBundle,
  TranslationParams,
} from "./types.ts";

interface StoredRemoteBundle {
  version: number;
  entries: LocaleDictionary;
}

const PLACEHOLDER_REGEX = /\{([a-zA-Z0-9_.-]+)\}/g;

function interpolate(template: string, params?: TranslationParams): string {
  if (params === undefined) {
    return template;
  }

  return template.replace(PLACEHOLDER_REGEX, (match, token: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, token)) {
      return match;
    }
    const value = params[token];
    if (value === undefined || value === null) {
      return match;
    }
    return String(value);
  });
}

function resolvePluralSuffix(count: number): "zero" | "one" | "other" {
  if (count === 0) {
    return "zero";
  }
  if (count === 1) {
    return "one";
  }
  return "other";
}

function isValidDictionary(value: unknown): value is LocaleDictionary {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  for (const entry of Object.values(value as Record<string, unknown>)) {
    if (typeof entry !== "string") {
      return false;
    }
  }
  return true;
}

export class I18nEngine {
  private currentLocale: string;
  private readonly fallbackLocale: string;
  private readonly bundledLocales = new Map<string, LocaleDictionary>();
  private readonly remoteBundles = new Map<string, StoredRemoteBundle>();
  private readonly listeners = new Set<I18nListener>();

  constructor(options: I18nEngineOptions) {
    const normalizedDefault = normalizeLocale(options.defaultLocale);
    this.currentLocale = normalizedDefault.length > 0 ? normalizedDefault : "en";

    const normalizedFallback =
      options.fallbackLocale !== undefined
        ? normalizeLocale(options.fallbackLocale)
        : this.currentLocale;
    this.fallbackLocale =
      normalizedFallback.length > 0 ? normalizedFallback : this.currentLocale;

    for (const [rawLocale, dict] of Object.entries(options.bundledLocales)) {
      const normalized = normalizeLocale(rawLocale);
      if (normalized.length > 0 && isValidDictionary(dict)) {
        this.bundledLocales.set(normalized, { ...dict });
      }
    }
  }

  getLocale(): string {
    return this.currentLocale;
  }

  setLocale(locale: string): void {
    const normalized = normalizeLocale(locale);
    if (normalized.length === 0 || normalized === this.currentLocale) {
      return;
    }

    this.currentLocale = normalized;
    this.notify({
      type: "locale_change",
      locale: this.currentLocale,
    });
  }

  isRtl(): boolean {
    return isRtlLocale(this.currentLocale);
  }

  getRemoteBundleVersion(locale: string): number {
    const normalized = normalizeLocale(locale);
    return this.remoteBundles.get(normalized)?.version ?? 0;
  }

  t(key: string, params?: TranslationParams): string {
    const chain = buildLocaleFallbackChain(
      this.currentLocale,
      this.fallbackLocale,
    );

    const candidateKeys = this.buildCandidateKeys(key, params);

    for (const locale of chain) {
      const remoteDict = this.remoteBundles.get(locale)?.entries;
      const bundledDict = this.bundledLocales.get(locale);

      for (const candidateKey of candidateKeys) {
        if (
          remoteDict !== undefined &&
          Object.prototype.hasOwnProperty.call(remoteDict, candidateKey)
        ) {
          const template = remoteDict[candidateKey];
          if (template !== undefined) {
            return interpolate(template, params);
          }
        }

        if (
          bundledDict !== undefined &&
          Object.prototype.hasOwnProperty.call(bundledDict, candidateKey)
        ) {
          const template = bundledDict[candidateKey];
          if (template !== undefined) {
            return interpolate(template, params);
          }
        }
      }
    }

    return key;
  }

  applyRemoteBundle(bundle: RemoteLocaleBundle): RemoteBundleApplyResult {
    if (
      bundle === null ||
      typeof bundle !== "object" ||
      typeof bundle.locale !== "string" ||
      typeof bundle.version !== "number" ||
      !Number.isInteger(bundle.version) ||
      bundle.version <= 0 ||
      !isValidDictionary(bundle.entries)
    ) {
      return { applied: false, reason: "E_I18N_INVALID_BUNDLE" };
    }

    const normalizedLocale = normalizeLocale(bundle.locale);
    if (normalizedLocale.length === 0) {
      return { applied: false, reason: "E_I18N_INVALID_BUNDLE" };
    }

    const currentVersion = this.remoteBundles.get(normalizedLocale)?.version ?? 0;
    if (bundle.version <= currentVersion) {
      return { applied: false, reason: "E_I18N_STALE_VERSION" };
    }

    this.remoteBundles.set(normalizedLocale, {
      version: bundle.version,
      entries: { ...bundle.entries },
    });

    this.notify({
      type: "remote_bundle_applied",
      locale: this.currentLocale,
      bundleLocale: normalizedLocale,
      bundleVersion: bundle.version,
    });

    return {
      applied: true,
      locale: normalizedLocale,
      version: bundle.version,
    };
  }

  subscribe(listener: I18nListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private buildCandidateKeys(
    key: string,
    params?: TranslationParams,
  ): string[] {
    const count = params?.count;
    if (typeof count === "number" && Number.isFinite(count)) {
      const suffix = resolvePluralSuffix(count);
      if (suffix === "zero") {
        return [`${key}.zero`, `${key}.other`, key];
      }
      return [`${key}.${suffix}`, key];
    }
    return [key];
  }

  private notify(event: I18nChangeEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}
