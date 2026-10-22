# C14 native diagnostic font resources

This revision connects the reviewed, unmodified Stint Ultra Condensed TTF and its OFL notice to the native project resources. It is a **Latin diagnostic sample**, not a CJK/Arabic fallback font. No production UI caller, native gate or formal installed App was changed.

| Platform | Source resource                                                                                                   | Registration                                                                                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android  | `apps/mobile/android/app/src/main/assets/fonts/StintUltraCondensed-Regular.ttf` and `StintUltraCondensed-OFL.txt` | RN 0.84's actual ReactFontManager looks up `fonts/<fontFamily>.ttf`; static requested family is `StintUltraCondensed-Regular`. No Gradle change or new native module.                                                                                           |
| iOS      | `apps/mobile/ios/Boilerplate/Resources/` contains the same font and notice                                        | Both files have explicit PBXFileReference/PBXBuildFile entries connected to the main App's Resources phase. `Boilerplate/Info.plist` UIAppFonts contains the copied bundle filename `StintUltraCondensed-Regular.ttf`. Debug/Release retain the same Info path. |
| Harmony  | No resource/registration change                                                                                   | RNOH font registration, packaging and runtime acceptance remain separate pending work.                                                                                                                                                                          |

Both native TTF copies are **40,272 bytes**, SHA-256 `1c32b77a50e960f9e88e29e1c65a0a15ffe277681ace0dbf207fafa7be23591e`. Both native OFL copies are **4,444 bytes**, SHA-256 `fc1e501d419d84a8f1a800adae092045002d7141241f498237611dbb8ea763d7`. They exactly match the reviewed originals in `assets/`; the original copyright/license is retained verbatim. Actual TTF name-table tests and the upstream metadata confirm PostScript name `StintUltraCondensed-Regular`.

The independent static descriptor is exported as `@foundation/ui/native-font` (`src/native-font.ts`). It contains only filenames, platform family names, license and sample/script scope. It does not contain runtime-verified fields, invoke OS registration or grant a ready capability. Root will connect the production reference later; merely requesting a font family can silently fall back and is not proof that the OS rendered it.

The original Info.plist/pbxproj bytes were saved before editing. A real `plutil` parse and structural before/after comparison confirms that Info only gained UIAppFonts; pbxproj only gained four resource objects plus their main group/Resources-phase references. Existing build settings, targets, native source entries and all other Info values are unchanged. No Session/Boot/provider header, native gate, Gradle, core UI component, Root screen or CI file was edited. Both native agents were informed and confirmed these resource edits do not overlap their source/TU work.

## Executed checks

```sh
node --test packages/foundation-ui/resources.test.mjs packages/foundation-ui/native-font.test.mjs
node apps/mobile/node_modules/typescript/bin/tsc --noEmit -p packages/foundation-ui/tsconfig.json
node apps/mobile/node_modules/eslint/bin/eslint.js --config packages/foundation-ui/eslint.config.mjs 'packages/foundation-ui/src/**/*.{ts,tsx}'
```

Results: **7/7 Node tests, 0 skips** (existing actual resource/TTF name tests 3 plus native-copy/configuration tests 4); package strict TS and typed ESLint/hooks pass. Native config tests use the actual macOS plutil parser, walk the root project's main App target/group/build-file/resource graph and check actual Info. Negative mutations demonstrate refusal of detached target/resource phases, missing font/license connections and mismatched UIAppFonts. They do not merely grep source strings. The two Apple-parser cases explicitly skip on non-macOS; native bytes/name checks still run there.

Compilation, archive/export, APK/IPA inspection, font registration queries and device rendering were **not executed**. Native agents are still finishing their freezes; Root must perform deliberate final builds after integration and capture the new source/runtime identities. Previous installed Apps/binary hashes and previous build evidence do not include these new resources.

- [x] Exact reviewed font/OFL bytes in both native source resource trees.
- [x] Connected iOS main-App resource phase and Info UIAppFonts, actual plist/pbx parser and semantic-diff evidence.
- [x] Static platform family descriptor, configuration graph negative checks, TS/lint.
- [ ] Root final native builds and exact APK/IPA file/hash/Info inspection after native freezes.
- [ ] Real OS font lookup and actual Latin glyph/large-type screenshots; A/I/H runtime acceptance.
- [ ] Harmony font registration and independent module resource/offline behavior.

C14 remains open. No font pixel or device acceptance is claimed.
