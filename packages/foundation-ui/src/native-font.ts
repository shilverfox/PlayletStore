/** Static native resource names only. A requested font family is not evidence
 * of native registration, rendered glyphs or support for other scripts. */
export const diagnosticFont = Object.freeze({
  filename: "StintUltraCondensed-Regular.ttf",
  licenseFilename: "StintUltraCondensed-OFL.txt",
  license: "OFL-1.1",
  sampleText: "Foundation ABC 012345",
  scriptScope: "latin-diagnostic-only",
  android: Object.freeze({
    family: "StintUltraCondensed-Regular",
    assetDirectory: "fonts",
  }),
  ios: Object.freeze({
    family: "StintUltraCondensed-Regular",
    bundleResource: "StintUltraCondensed-Regular.ttf",
  }),
});
