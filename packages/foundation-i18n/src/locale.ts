import type { CurrencyFormatOptions } from "./types.ts";

const RTL_PRIMARY_SUBTAGS = new Set([
  "ar",
  "he",
  "fa",
  "ur",
  "iw",
  "ps",
  "ug",
]);

const FALLBACK_CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: "¥",
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  HKD: "HK$",
  TWD: "NT$",
  KRW: "₩",
};

const DEFAULT_LOCALE_BY_CURRENCY: Record<string, string> = {
  CNY: "zh-CN",
  USD: "en-US",
  EUR: "de-DE",
  GBP: "en-GB",
  JPY: "ja-JP",
  HKD: "zh-HK",
  TWD: "zh-TW",
  KRW: "ko-KR",
};

/**
 * Normalizes a raw locale string (e.g. `zh_CN`, `en_us`, `ZH_hans_cn`)
 * into canonical BCP-47 casing (`zh-CN`, `en-US`, `zh-Hans-CN`).
 */
export function normalizeLocale(rawLocale: string): string {
  if (typeof rawLocale !== "string") {
    return "";
  }

  const trimmed = rawLocale.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const parts = trimmed
    .replace(/_/g, "-")
    .split("-")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  if (parts.length === 0) {
    return "";
  }

  const normalized: string[] = [];
  let inExtension = false;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined) {
      continue;
    }

    if (i === 0) {
      normalized.push(part.toLowerCase());
      continue;
    }

    if (inExtension) {
      normalized.push(part.toLowerCase());
      continue;
    }

    if (part.length === 1) {
      inExtension = true;
      normalized.push(part.toLowerCase());
      continue;
    }

    if (/^[a-zA-Z]{4}$/.test(part)) {
      // ISO 15924 script subtag (e.g. Hans, Hant, Latn)
      normalized.push(part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());
    } else if (/^[a-zA-Z]{2}$/.test(part) || /^\d{3}$/.test(part)) {
      // ISO 3166-1 alpha-2 or UN M.49 region subtag (e.g. CN, US, 419)
      normalized.push(part.toUpperCase());
    } else {
      normalized.push(part.toLowerCase());
    }
  }

  return normalized.join("-");
}

function pushLocalePrefixes(target: string[], seen: Set<string>, rawLocale: string): void {
  const normalized = normalizeLocale(rawLocale);
  if (normalized.length === 0) {
    return;
  }

  const parts = normalized.split("-");
  for (let len = parts.length; len >= 1; len -= 1) {
    const candidate = parts.slice(0, len).join("-");
    if (!seen.has(candidate)) {
      seen.add(candidate);
      target.push(candidate);
    }
  }
}

/**
 * Builds an ordered, deduplicated BCP-47 fallback chain.
 * Example: `buildLocaleFallbackChain("zh-Hans-CN", "en")`
 * -> `["zh-Hans-CN", "zh-Hans", "zh", "en"]`.
 */
export function buildLocaleFallbackChain(
  locale: string,
  fallbackLocale?: string,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();

  pushLocalePrefixes(chain, seen, locale);
  if (fallbackLocale !== undefined) {
    pushLocalePrefixes(chain, seen, fallbackLocale);
  }

  return chain;
}

/**
 * Returns `true` if the locale's primary language subtag is right-to-left.
 */
export function isRtlLocale(locale: string): boolean {
  const normalized = normalizeLocale(locale);
  if (normalized.length === 0) {
    return false;
  }
  const primary = normalized.split("-")[0];
  return primary !== undefined && RTL_PRIMARY_SUBTAGS.has(primary);
}

function formatWithFallback(amountCents: number, currency: string): string {
  const isNegative = amountCents < 0;
  const absAmount = Math.abs(amountCents) / 100;
  const fixed = absAmount.toFixed(2);
  const [intPart = "0", decPart = "00"] = fixed.split(".");
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const symbol = FALLBACK_CURRENCY_SYMBOLS[currency];
  const sign = isNegative ? "-" : "";

  if (symbol !== undefined) {
    return `${sign}${symbol}${groupedInt}.${decPart}`;
  }
  return `${sign}${currency} ${groupedInt}.${decPart}`;
}

/**
 * Formats an integer amount in cents into a localized currency string.
 * Uses `Intl.NumberFormat` when available, with a deterministic fallback
 * for minimal JS runtimes (such as stripped Hermes builds).
 */
export function formatCurrency(options: CurrencyFormatOptions): string {
  const currency = options.currency.trim().toUpperCase();
  const amountCents = Number.isFinite(options.amountCents) ? options.amountCents : 0;
  const amount = amountCents / 100;

  const requestedLocale = options.locale !== undefined
    ? normalizeLocale(options.locale)
    : "";
  const effectiveLocale =
    requestedLocale.length > 0
      ? requestedLocale
      : (DEFAULT_LOCALE_BY_CURRENCY[currency] ?? "en-US");

  if (typeof Intl !== "undefined" && typeof Intl.NumberFormat === "function") {
    try {
      const formatter = new Intl.NumberFormat(effectiveLocale, {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      return formatter.format(amount);
    } catch {
      // Fall through to deterministic formatter if Intl lacks locale/currency data
    }
  }

  return formatWithFallback(amountCents, currency);
}
