export type LocaleDictionary = Record<string, string>;

export interface RemoteLocaleBundle {
  locale: string;
  version: number;
  entries: LocaleDictionary;
}

export interface CurrencyFormatOptions {
  locale?: string;
  currency: string;
  amountCents: number;
}

export interface I18nEngineOptions {
  defaultLocale: string;
  fallbackLocale?: string;
  bundledLocales: Record<string, LocaleDictionary>;
}

export type TranslationParamValue = string | number | boolean | null | undefined;

export type TranslationParams = Record<string, TranslationParamValue>;

export type RemoteBundleErrorReason =
  | "E_I18N_STALE_VERSION"
  | "E_I18N_INVALID_BUNDLE";

export interface RemoteBundleApplyResult {
  applied: boolean;
  reason?: RemoteBundleErrorReason;
  locale?: string;
  version?: number;
}

export interface I18nChangeEvent {
  type: "locale_change" | "remote_bundle_applied";
  locale: string;
  bundleLocale?: string;
  bundleVersion?: number;
}

export type I18nListener = (event: I18nChangeEvent) => void;
