import assert from "node:assert/strict";
import test from "node:test";
import {
  I18nEngine,
  buildLocaleFallbackChain,
  formatCurrency,
  isRtlLocale,
  normalizeLocale,
} from "../../packages/foundation-i18n/dist/index.js";

test("BCP-47 locale normalization, fallback chain, and RTL detection", () => {
  assert.equal(normalizeLocale("zh_CN"), "zh-CN");
  assert.equal(normalizeLocale("en_us"), "en-US");
  assert.equal(normalizeLocale("ZH_hans_cn"), "zh-Hans-CN");
  assert.equal(normalizeLocale("  ar_sa "), "ar-SA");
  assert.equal(normalizeLocale(""), "");

  assert.deepEqual(buildLocaleFallbackChain("zh-Hans-CN", "en"), [
    "zh-Hans-CN",
    "zh-Hans",
    "zh",
    "en",
  ]);
  assert.deepEqual(buildLocaleFallbackChain("en_us", "en"), ["en-US", "en"]);
  assert.deepEqual(buildLocaleFallbackChain("zh_Hans_CN", "en_US"), [
    "zh-Hans-CN",
    "zh-Hans",
    "zh",
    "en-US",
    "en",
  ]);

  assert.equal(isRtlLocale("ar-SA"), true);
  assert.equal(isRtlLocale("he-IL"), true);
  assert.equal(isRtlLocale("fa-IR"), true);
  assert.equal(isRtlLocale("ur-PK"), true);
  assert.equal(isRtlLocale("iw"), true);
  assert.equal(isRtlLocale("ps-AF"), true);
  assert.equal(isRtlLocale("ug-CN"), true);

  assert.equal(isRtlLocale("zh-CN"), false);
  assert.equal(isRtlLocale("en-US"), false);
  assert.equal(isRtlLocale(""), false);
});

test("I18nEngine resolves fallback chain, interpolates {name}, and pluralizes count 0 / 1 / 5", () => {
  const engine = new I18nEngine({
    defaultLocale: "zh_Hans_CN",
    fallbackLocale: "en",
    bundledLocales: {
      "zh-Hans-CN": {
        "home.title": "短剧精选",
      },
      "zh-Hans": {
        "home.greeting": "欢迎回来，{name}！",
      },
      zh: {
        "home.subtitle": "精彩好剧每日更新",
      },
      en: {
        "home.title": "Playlet Picks",
        "home.greeting": "Welcome back, {name}!",
        "home.onlyEnglish": "English fallback only",
        "episodes.remaining.zero": "No episodes left",
        "episodes.remaining.one": "1 episode left for {name}",
        "episodes.remaining.other": "{count} episodes left for {name}",
      },
    },
  });

  assert.equal(engine.getLocale(), "zh-Hans-CN");
  assert.equal(engine.isRtl(), false);

  // Fallback chain: zh-Hans-CN -> zh-Hans -> zh -> en
  assert.equal(engine.t("home.title"), "短剧精选");
  assert.equal(engine.t("home.greeting", { name: "小李" }), "欢迎回来，小李！");
  assert.equal(engine.t("home.subtitle"), "精彩好剧每日更新");
  assert.equal(engine.t("home.onlyEnglish"), "English fallback only");

  // Missing key returns the key itself
  assert.equal(engine.t("missing.key.name"), "missing.key.name");

  // Unmatched placeholder stays intact
  assert.equal(engine.t("home.greeting"), "欢迎回来，{name}！");

  // Switch to en and verify pluralization (0 / 1 / 5)
  engine.setLocale("en_US");
  assert.equal(engine.getLocale(), "en-US");
  assert.equal(
    engine.t("episodes.remaining", { count: 0, name: "Alex" }),
    "No episodes left",
  );
  assert.equal(
    engine.t("episodes.remaining", { count: 1, name: "Alex" }),
    "1 episode left for Alex",
  );
  assert.equal(
    engine.t("episodes.remaining", { count: 5, name: "Alex" }),
    "5 episodes left for Alex",
  );

  // Switch to RTL locale
  engine.setLocale("ar_SA");
  assert.equal(engine.getLocale(), "ar-SA");
  assert.equal(engine.isRtl(), true);
});

test("formatCurrency formats CNY and USD cleanly with Intl and deterministic fallback", () => {
  const cny = formatCurrency({
    amountCents: 1990,
    currency: "CNY",
    locale: "zh-CN",
  });
  const usd = formatCurrency({
    amountCents: 999,
    currency: "USD",
    locale: "en-US",
  });

  assert.equal(cny, "¥19.90");
  assert.equal(usd, "$9.99");

  // Deterministic fallback when Intl.NumberFormat is unavailable (e.g. minimal Hermes)
  const originalNumberFormat = Intl.NumberFormat;
  try {
    // @ts-expect-error simulating Hermes environment without Intl.NumberFormat
    Intl.NumberFormat = undefined;
    assert.equal(
      formatCurrency({ amountCents: 1990, currency: "CNY" }),
      "¥19.90",
    );
    assert.equal(
      formatCurrency({ amountCents: 999, currency: "USD" }),
      "$9.99",
    );
    assert.equal(
      formatCurrency({ amountCents: -123456, currency: "USD" }),
      "-$1,234.56",
    );
  } finally {
    Intl.NumberFormat = originalNumberFormat;
  }
});

test("Hot-update applyRemoteBundle overlays bundled strings, notifies subscribers, and rejects stale downgrades", () => {
  const engine = new I18nEngine({
    defaultLocale: "zh-CN",
    fallbackLocale: "en",
    bundledLocales: {
      "zh-CN": {
        "paywall.cta": "立即解锁全集",
        "paywall.note": "支持随时取消",
      },
      en: {
        "paywall.cta": "Unlock All Episodes",
      },
    },
  });

  const events = [];
  const unsubscribe = engine.subscribe((event) => {
    events.push(event);
  });

  assert.equal(engine.t("paywall.cta"), "立即解锁全集");
  assert.equal(engine.t("paywall.note"), "支持随时取消");

  // Apply remote bundle v2
  const applyV2 = engine.applyRemoteBundle({
    locale: "zh_cn",
    version: 2,
    entries: {
      "paywall.cta": "限时特惠：立即解锁",
    },
  });
  assert.equal(applyV2.applied, true);
  assert.equal(applyV2.locale, "zh-CN");
  assert.equal(applyV2.version, 2);

  // Remote string overlays bundled string; non-overridden bundled string remains available
  assert.equal(engine.t("paywall.cta"), "限时特惠：立即解锁");
  assert.equal(engine.t("paywall.note"), "支持随时取消");
  assert.equal(engine.getRemoteBundleVersion("zh-CN"), 2);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "remote_bundle_applied");
  assert.equal(events[0].bundleLocale, "zh-CN");
  assert.equal(events[0].bundleVersion, 2);

  // Reject equal version (v2) and downgrade version (v1)
  const rejectEqual = engine.applyRemoteBundle({
    locale: "zh-CN",
    version: 2,
    entries: {
      "paywall.cta": "不应该生效",
    },
  });
  assert.deepEqual(rejectEqual, {
    applied: false,
    reason: "E_I18N_STALE_VERSION",
  });

  const rejectDowngrade = engine.applyRemoteBundle({
    locale: "zh-CN",
    version: 1,
    entries: {
      "paywall.cta": "旧版本文案",
    },
  });
  assert.deepEqual(rejectDowngrade, {
    applied: false,
    reason: "E_I18N_STALE_VERSION",
  });

  // Reject invalid bundle
  const rejectInvalid = engine.applyRemoteBundle({
    locale: "",
    version: 3,
    entries: {},
  });
  assert.deepEqual(rejectInvalid, {
    applied: false,
    reason: "E_I18N_INVALID_BUNDLE",
  });

  // Active string and event count unchanged after rejected bundles
  assert.equal(engine.t("paywall.cta"), "限时特惠：立即解锁");
  assert.equal(events.length, 1);

  // Locale change notifies subscriber
  engine.setLocale("en");
  assert.equal(events.length, 2);
  assert.equal(events[1].type, "locale_change");
  assert.equal(events[1].locale, "en");

  // Unsubscribe stops further notifications
  unsubscribe();
  engine.setLocale("zh-CN");
  assert.equal(events.length, 2);
});
