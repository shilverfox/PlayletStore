# Shared UI foundation — C14/C15 development slice

This package supplies shared React Native UI, explicit presentation contracts and a real caller example. It reuses the installed React 19/RN 0.84 primitives; it introduces no UI library or native dependency. It does **not** replace the application's TCM theme/MMKV owner, i18next owner, navigation, SafeAreaProvider/SafeScreen, Session, networking policy or Query cache.

## Delivered API

| API                                           | Behavior                                                                                                                                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FoundationUIProvider`, `tokensFromTCM`       | Controlled semantic colors/spacing/type/touch targets, translated messages, explicit locale/timeZone/direction. Existing theme changes update mounted components; this package does not persist settings.                                                                                        |
| `UIButton`                                    | Disabled/loading semantics, minimum 48 dp target, font scaling, same-turn single execution; synchronous throw and rejected actions show a localized safe failure and reach optional `onError`. Unmount aborts the UI action's signal and ignores late completion.                                |
| `UIField`, `UIForm`                           | Controlled string fields, visible label/error and accessibility hints. Form validates a frozen submit snapshot, blocks duplicate submits and edits while busy; `formKey` change/unmount aborts the old UI operation. Late errors cannot overwrite the new form.                                  |
| `UILoading`, `UIEmpty`, `UIError`, `UINotice` | Busy state, empty copy, safe error/retry and inline polite announcements. These are presentation components, not a global toast service.                                                                                                                                                         |
| `UIDialog`                                    | RN Modal, modal accessibility prop, scrollable body, explicit close/escape handling; async action blocks close even before the next render. Hiding unmounts action controls and aborts their signal. Actual screen-reader focus placement/trapping/restoration remains a device acceptance item. |
| `UIScreen`                                    | KeyboardAvoidingView and optional scrolling. Host supplies safe-area/bar ownership and keyboard offset. Use `scroll={false}` with a bounded FlatList; never nest the paged list inside its vertical ScrollView.                                                                                  |
| `useUIPaging`, `UIPagedList`                  | Injected real cursor port, single append request, refresh cancellation and stale-result isolation, item-key deduplication, cursor-cycle refusal, exact failed-operation retry, native pull refresh and accessible explicit buttons. After a failure, scrolling does not automatically retry.     |
| `formatUINumber`, `formatUIDate`              | Explicit locale/timeZone; `{status,text}` distinguishes formatted, unsupported and invalid. Unsupported Intl/locale/timeZone returns unlocalized numeric or ISO UTC text with `unsupported`, never a falsely localized result. No currency unit conversion is performed.                         |
| `nativeDirectionStatus`                       | Reports `aligned` or `restart-required` against the host's current native RTL state. It never mutates I18nManager.                                                                                                                                                                               |
| `UIShowcase` export subpath                   | Real composed form/list/dialog/state/resource caller. Requires injected loadPage/onSubmit ports and supports translated labels; no fake server, health ACK or production admission bypass. Query-key replacement remounts local form/dialog state.                                               |

The request signals and guards govern **UI lifetime only**. Ports must keep real Session/auth admission, native resource ownership and server semantics. An abort signal does not prove the server did not perform a side effect. `onSubmit` fulfills only for caller-defined successful completion and rejects for failure; this package does not retry writes or generate idempotency identities. Error observers receive the original error for host reporting and must not throw; rendered errors never display raw exception contents.

The host must change `queryKey`/`formKey` (or remount) whenever its query/form owner changes, including Session realm, account or environment changes. Replacing a port function alone with the same key does not retire that owner; the hook deliberately supports ordinary function updates without restarting the query on every render. These keys describe UI ownership and are not new native authority or Session identities.

## Host integration boundary

Root will connect consumers after independent acceptance. No App, BootHost, HostContext, ModuleLab, navigation, native file or existing CI source was modified for this slice.

```tsx
// Inside the existing TCM/i18next providers; there is no second settings owner.
const theme = useTheme();
const tokens = useMemo(() => tokensFromTCM(theme), [theme]);
<FoundationUIProvider
  tokens={tokens}
  direction={hostLocale.direction}
  locale={hostLocale.locale}
  timeZone={hostLocale.timeZone}
  messages={translatedMessages}
>
  <UIShowcase
    queryKey={actualQueryKey}
    loadPage={actualCursorPort}
    onSubmit={actualSubmitPort}
    labels={translatedShowcaseLabels}
  />
</FoundationUIProvider>;
```

`hostLocale` above represents explicit host inputs, not an implemented locale service in this package. A changed JS direction can render logical start/end/text direction immediately, but native navigation/system controls require host-owned RTL configuration and a fresh launch when `nativeDirectionStatus` reports `restart-required`. The package neither invokes forceRTL nor promises a live native direction change. Existing i18next en/fr fallback and persistence remain owned by the application; the package does not assume that arbitrary tags or Intl exist on Harmony.

## Font and static resource example

`assets/foundation-sample.png` is an original 16×16 geometric static sample. UIShowcase imports it through the ordinary bundler asset pipeline and marks it decorative. Existing application IconByVariant/AssetByVariant/Skeleton remain reusable; no second SVG/icon loader was created.

`assets/StintUltraCondensed-Regular.ttf` is an **unmodified**, 40,272-byte Google Fonts font, SHA-256 `1c32b77a50e960f9e88e29e1c65a0a15ffe277681ace0dbf207fafa7be23591e`. Its [upstream OFL-1.1 notice](https://raw.githubusercontent.com/google/fonts/main/ofl/stintultracondensed/OFL.txt), copyright and [font metadata](https://raw.githubusercontent.com/google/fonts/main/ofl/stintultracondensed/METADATA.pb) are included alongside the font. All downloaded bytes/origins are recorded in `assets/sources.json`; no unknown font was copied from a build artifact. Font redistribution must retain the included OFL/copyright. The original sample PNG is CC0.

The font is a **Latin diagnostic sample**, not the product's Arabic/CJK fallback font. Its PostScript name is `StintUltraCondensed-Regular`; the resource tests read the actual TTF name table. UIShowcase defaults to “Custom font registration pending.” Only after actual host registration should a caller supply `registeredFontFamily`; supplying a family name requests RN rendering and does not attest that the OS used the font.

- Android: host must package the actual TTF as a native font asset and confirm the registered family/filename on the release binary.
- iOS: host must include the TTF in the target resources and UIAppFonts, then confirm the native PostScript family and actual rendered glyphs.
- Harmony/RNOH: host must use its supported font registration/rawfile resource route and verify the registered family on a device. No Harmony adapter or runtime registration was implemented here.
- Independent A/B bundles: Root must decide shared host registration versus module-owned files, include all resources/licenses in signed inventory and verify remote/inline/offline loading. Having this source asset in the repository does not prove either module's final resource graph or OTA font loading.

## Accessibility and adaptation contract

Text keeps font scaling enabled, does not impose a global max font multiplier or truncate labels, and uses explicit writingDirection/text alignment. Controls use minimum rather than fixed heights, logical start/end borders and themed text/background colors. Labels and operation names are caller-translated strings. Fields pass native keyboard/secure input props while retaining controlled value/disabled behavior. Notices use polite live regions; errors use alert roles; dialog exposes accessibilityViewIsModal and escape/close handling.

Native traversal order, focus restoration, announcement timing, keyboard reachability, small screens/rotation, safe-area/system bars, contrast under custom tokens and long RTL text are **not proved by renderer props**. Root must verify these with actual A/I/H view trees, screenshots and manual screen-reader records. This slice has no device screenshots or OS accessibility acceptance.

## Executed verification

```sh
node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-ui/jest.config.cjs --runInBand
node --test packages/foundation-ui/resources.test.mjs
node apps/mobile/node_modules/typescript/bin/tsc --noEmit -p packages/foundation-ui/tsconfig.json
node apps/mobile/node_modules/eslint/bin/eslint.js --config packages/foundation-ui/eslint.config.mjs 'packages/foundation-ui/src/**/*.{ts,tsx}'
```

Actual results: React caller **20/20**, resource/binary provenance **3/3**, strict TS and strict typed ESLint/hooks passed. No snapshot tests. React tests mount the real package components and real Showcase using explicit mocked RN primitives/FlatList and an image-registry stand-in; they test UI caller behavior and cancellation races, **not native rendering/virtualization or actual image/font resolution**. The retirement case also calls saved field/form/modal callbacks after real unmount and verifies no caller mutation. Root review added query-owner method isolation (including a→b→a), dialog visibility-cycle isolation and same-query refresh coalescing to one in-flight Promise. Old methods cannot refresh or append the new query; old native close/escape callbacks cannot close a reopened dialog. The first test attempt had a circular JSON issue in the test-only FlatList props serialization; it was corrected by inspecting real Text children. Initial lint command needed its file glob fixed; subsequent strict lint findings were fixed without removing strict rules. Original attempt logs remain in artifacts.

The initial r1 results above are preserved historical scope. Root subsequently connected the real app navigation screen and existing ThemeProvider/i18next, added a single FlatList header, and registered the executable suites in the shared verifier/CI. Latest independent checks: shared core/localization React 25/25, actual app callers 8/8, resource/native-font configuration 7/7, types/lint and both production-mode JS bundles. See `docs/tasks/b15b-ui-font-consumer.md` and `docs/development-progress.md` from the repository root.

Android/iOS now contain the reviewed font and OFL in their native resource graphs. Separate native simulator probes loaded the exact bytes and rendered Latin glyphs, with screenshots and native metrics. These are not full RN app/device acceptance. The app requests this family only for the separate Latin sample; localized and business text keep system fonts. Harmony resource integration is tracked separately and cannot inherit A/I evidence.

## Checklist

- [x] Shared component/token/provider boundary with existing owners preserved.
- [x] Controlled form/action guards, paging races/retry semantics and accessible props tested through real React callers.
- [x] Explicit locale/RTL/Intl unsupported contract, real licensed font and static image source examples.
- [x] Package strict TS, typed ESLint/hooks and resource tests.
- [x] Root internal host screen and unified verifier/CI registration; independent signed-module resource acceptance remains open.
- [ ] Actual A/I/H theme/font/resource/RTL/read-screen/large-type/keyboard/rotation matrix.
- [ ] Native page consistency, modal focus restoration and any product-required toast overlay service.
- [ ] Harmony font/Intl/layout adapter and device acceptance; A/B signed module resource/offline validation.

C14/C15/H03/H04 remain open until those real integration and runtime checks are complete.
