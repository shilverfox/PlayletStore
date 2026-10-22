# C15 existing-i18next presentation bridge

`apps/mobile/src/foundation/ui-localization.ts` exports `useFoundationUIStrings()` and its `FoundationUIStrings` type. The hook calls the existing `useTranslation('foundation_ui')`; there is no production `createInstance()`, new persistence owner, time-zone detection or native RTL mutation.

It returns:

- `locale`: current `i18n.resolvedLanguage ?? i18n.language`, so unsupported requested locales use the actual resolved dictionary language.
- `direction`: `i18n.dir(locale)` from the same existing instance.
- `messages`: complete `UIMessages` for the shared controls (8 strings).
- `labels`: the typed UIShowcase label contract (10 strings).
- `screen`: `open`, `back`, `theme`, `direction`, `rtlRestart`, `titleCaption`, `appSnapshot`, `numberLabel`, `dateLabel`, `formatUnsupported`, `blocked` (11 strings).

English/French dictionaries add only a top-level `foundation_ui` namespace, parallel to the existing `boilerplate`. Existing boilerplate values, the default French initialization, fallback, MMKV settings and language selection owner are retained. The hook subscribes through react-i18next, so mounted consumers update on language change. The host passes its actual app-info timeZone to the formatter/provider; this hook does not invent one.

Presentation copy uses **Display heading / Update heading / Heading updated** (and complete French equivalents). The example updates local presentation state only; no business data save or server acknowledgement is claimed. Other strings describe the real app-info snapshot, unsupported formatting and host readiness.

Root connects this bridge to its actual Shared UI screen; this slice does not modify ModuleLab, App, BootHost, HostContext, Application, navigation, unified verification or CI. The earlier foundation-ui source/manifest/archive remains a historical accepted slice; this addition receives a separate manifest.

Executed verification:

```sh
node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-ui/jest.localization.config.cjs --runInBand
node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-ui/jest.config.cjs --runInBand
# From apps/mobile:
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js src/foundation/ui-localization.ts
```

The isolated localization suite passes **3/3**, using actual React, react-i18next and isolated i18next test instances injected with `I18nextProvider`. It checks both complete 29-key dictionaries, one mounted caller changing en→fr→en without remount, and unsupported-requested-locale resolution. It does not mock translation text or invoke native RTL. Test instances stay in test code. The complete UI Jest config now discovers **23/23** (the existing 20 core plus these same 3 localization cases); these counts are overlapping and must not be added together. App strict TS and the hook's existing app ESLint rules pass. No snapshots or device screenshots.

- [x] Existing-instance typed hook and complete en/fr namespace.
- [x] Real mounted language-change caller and exact key-set coverage.
- [x] Existing app TS/lint checks; no default language or owner change.
- [ ] Root actual screen integration and unified verifier/CI acceptance.
- [ ] Native language/RTL restart, reading order, screen reader, formatting and three-platform runtime acceptance.

C15 remains open. The full-app TS run is a development checkpoint while other agents work, not a final signed artifact or whole-source runtime freeze.
