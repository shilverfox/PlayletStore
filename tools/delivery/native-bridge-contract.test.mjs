import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, readCatalog } from "./catalog.mjs";
import { checkPackages } from "./check-packages.mjs";
import {
  extractObjCBridges,
  collectNativeBridgeContract,
  assertNativeBridgeContract,
  baselinePath,
} from "./native-bridge-contract.mjs";

const wrap = (declarations) =>
  `@implementation Example\nRCT_EXPORT_MODULE(Example)\n${declarations}\n@end`;

test("non-bridge Objective-C categories do not duplicate the primary implementation", () => {
  const primary = wrap("RCT_EXPORT_METHOD(run) {}");
  const categories = `
@implementation Example (Files)
- (void)closeFiles {}
@end
@implementation Example (Script)
- (void)executeScript {}
@end`;
  assert.deepEqual(
    extractObjCBridges(primary + categories),
    extractObjCBridges(primary),
  );
  assert.throws(
    () => extractObjCBridges(primary + primary),
    /Duplicate implementation Example/,
  );
  assert.throws(
    () => extractObjCBridges(categories + categories),
    /Duplicate implementation Example\(Files\)/,
  );
});

test("category bridge declarations and malformed categories cannot escape review", () => {
  for (const declaration of [
    "RCT_EXPORT_MODULE(Example)",
    "RCT_EXPORT_METHOD(run) {}",
    "RCT_EXPORT_UNSUPPORTED(run)",
  ])
    assert.throws(
      () =>
        extractObjCBridges(
          `@implementation Example (Files)\n${declaration}\n@end`,
        ),
      /categories are unsupported|Unsupported RN declaration/,
    );
  for (const name of ["", "Files Extra", "Files, Extra"])
    assert.throws(
      () => extractObjCBridges(`@implementation Example (${name})\n@end`),
      /category name/,
    );
});
const baseline = () => JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const source = (file) => fs.readFileSync(path.join(root, file), "utf8");
// These inputs contain declaration tokens only, never literals or bodies.
// Match the same declaration across whitespace-only formatter changes while
// still requiring a unique real mutation target before checking the contract.
const declarationPattern = (text) =>
  new RegExp(
    text
      .match(/[A-Za-z_][A-Za-z_0-9]*|[^\s]/g)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s*"),
    "g",
  );

test("main package check rejects an actual Files remap change missing from the old header baseline", () => {
  const target = path.join(
    root,
    "packages/foundation-native-files/ios/FoundationFiles.m",
  );
  const read = fs.readFileSync;
  const original = read(target, "utf8");
  const before = "RCT_REMAP_METHOD(readText, readText:";
  const pattern = declarationPattern(before);
  assert.equal([...original.matchAll(pattern)].length, 1);
  let overlaid = 0;
  fs.readFileSync = function (file, ...args) {
    const value = read.call(this, file, ...args);
    if (typeof file === "string" && path.resolve(file) === target) {
      overlaid++;
      assert.equal(typeof value, "string");
      return value.replace(
        pattern,
        "RCT_REMAP_METHOD(changedReadText, readText:",
      );
    }
    return value;
  };
  try {
    assert.throws(
      () => checkPackages(),
      /Native bridge contract: Public RN declarations changed/,
    );
    assert.ok(overlaid > 0);
  } finally {
    fs.readFileSync = read;
  }
  assert.equal(read(target, "utf8"), original);
});
export const mutationCases = [
  {
    name: "HTTP module",
    file: "packages/foundation-native-http/ios/FoundationNetwork.mm",
    before: "RCT_EXPORT_MODULE(FoundationNetwork)",
    after: "RCT_EXPORT_MODULE(ChangedNetwork)",
  },
  {
    name: "HTTP selector",
    file: "packages/foundation-native-http/ios/FoundationNetwork.mm",
    before: "RCT_EXPORT_METHOD(request:(NSDictionary *)input",
    after: "RCT_EXPORT_METHOD(changedRequest:(NSDictionary *)input",
  },
  {
    name: "HTTP parameter type",
    file: "packages/foundation-native-http/ios/FoundationNetwork.mm",
    before: "RCT_EXPORT_METHOD(request:(NSDictionary *)input",
    after: "RCT_EXPORT_METHOD(request:(NSString *)input",
  },
  {
    name: "Files module",
    file: "packages/foundation-native-files/ios/FoundationFiles.m",
    before: "RCT_EXPORT_MODULE(FoundationFiles)",
    after: "RCT_EXPORT_MODULE(ChangedFiles)",
  },
  {
    name: "Files JS remap",
    file: "packages/foundation-native-files/ios/FoundationFiles.m",
    before: "RCT_REMAP_METHOD(readText, readText:",
    after: "RCT_REMAP_METHOD(changedReadText, readText:",
  },
  {
    name: "Files native selector",
    file: "packages/foundation-native-files/ios/FoundationFiles.m",
    before: "RCT_REMAP_METHOD(readText, readText:",
    after: "RCT_REMAP_METHOD(readText, changedReadText:",
  },
  {
    name: "Files parameter type",
    file: "packages/foundation-native-files/ios/FoundationFiles.m",
    before: "RCT_REMAP_METHOD(readText, readText:(NSString *)path",
    after: "RCT_REMAP_METHOD(readText, readText:(NSNumber *)path",
  },
];
export function mutatedContract(item) {
  const original = source(item.file);
  const pattern = declarationPattern(item.before);
  assert.equal(
    [...original.matchAll(pattern)].length,
    1,
    "Mutation must target exactly one actual declaration",
  );
  return collectNativeBridgeContract({
    readSource: (file) =>
      file === item.file ? original.replace(pattern, item.after) : source(file),
  });
}

test("actual public catalog declarations match independent baseline", () => {
  const actual = collectNativeBridgeContract();
  assertNativeBridgeContract(actual, baseline());
  assert.equal(actual.sources.length, 14);
  const diagnostics = actual.sources.find(
    (s) => s.package === "@foundation/native-observability",
  );
  assert.equal(
    diagnostics.implementations[0].module,
    "FoundationNativeDiagnostics",
  );
  assert.deepEqual(
    diagnostics.implementations[0].declarations
      .filter((d) => d.kind === "method")
      .map((d) => [d.jsName, d.synchronous]),
    [
      ["acknowledge", false],
      ["clear", false],
      ["getStatus", false],
      ["readPending", false],
    ],
  );
  const session = actual.sources.find(
    (source) => source.package === "@foundation/native-session",
  );
  assert.equal(session.implementations.length, 1);
  assert.equal(session.implementations[0].module, "FoundationSession");
  assert.deepEqual(
    session.implementations[0].declarations
      .filter((declaration) => declaration.kind === "method")
      .map((declaration) => [declaration.jsName, declaration.selector]),
    [
      ["evaluateReleaseScriptV3", "evaluateReleaseScriptV3:"],
      ...[
        "acknowledgeCleanupV3",
        "attach",
        "closeReleaseRuntimeV3",
        "ensureLifecycleV3",
        "execute",
        "getCapabilities",
        "getLifecycleCapabilitiesV3",
        "inspect",
        "inspectLifecycleOperationV3",
        "inspectSessionOperationV3",
        "openReleaseRuntimeV3",
        "prepareCandidateV3",
        "receiveReleaseTransferV3",
        "releaseModuleFileV3",
      ].map((name) => [name, name + ":resolver:rejecter:"]),
    ],
  );
  assert.equal(
    actual.sources
      .find((s) => s.package === "@foundation/native-http")
      .implementations[0].declarations.filter((d) => d.kind === "method")
      .length,
    21,
  );
  assert.equal(
    actual.sources
      .find((s) => s.package === "@foundation/native-files")
      .implementations[0].declarations.filter((d) => d.kind === "method")
      .length,
    27,
  );
});
for (const item of mutationCases)
  test("reject real public-source mutation: " + item.name, () => {
    assert.throws(
      () => assertNativeBridgeContract(mutatedContract(item), baseline()),
      new RegExp(item.file.replaceAll(".", "\\.")),
    );
  });
test("lexical fake macros in strings/chars/comments/raw strings are ignored", () => {
  const actual = extractObjCBridges(
    wrap(`
// RCT_EXPORT_METHOD(fake:(BOOL)x)
/* RCT_EXPORT_MODULE(Fake) */
const char *a = "RCT_EXPORT_METHOD(fake:(BOOL)x) \\\" RCT_EXPORT_MODULE(Fake)";
NSString *b = @"RCT_EXPORT_VIEW_PROPERTY(fake, BOOL)";
const char *c = R"TAG(quote " RCT_EXPORT_MODULE(Fake) )TAG";
char d = '\\'';
RCT_EXPORT_METHOD(real:(NSDictionary<NSString *, id> *)input resolver:(RCTPromiseResolveBlock)resolve) {}
`),
  );
  assert.equal(actual[0].declarations.length, 2);
  assert.equal(
    actual[0].declarations.find((d) => d.kind === "method").selector,
    "real:resolver:",
  );
});
test("escaped newline is joined before lexing line comments and macro identifiers", () => {
  assert.deepEqual(
    extractObjCBridges(
      wrap(
        "// ignored \\\nRCT_EXPORT_MODULE(Fake)\nRCT_EXPORT_\\\nMETHOD(real) {}",
      ),
    ),
    extractObjCBridges(wrap("RCT_EXPORT_METHOD(real) {}")),
  );
});
test("only method declarations matter, not bodies, whitespace, comments or local parameter names", () => {
  const a = wrap(
    "RCT_EXPORT_METHOD(read:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve) { resolve(nil); }",
  );
  const b = wrap(
    "RCT_EXPORT_METHOD( read : ( NSDictionary/* type */ * ) renamed resolver : ( RCTPromiseResolveBlock ) done ) { done(@123); }",
  );
  assert.deepEqual(extractObjCBridges(a), extractObjCBridges(b));
});
test("remap, blocking synchronous and all supported view/shadow property forms preserve signatures", () => {
  const a = extractObjCBridges(
    wrap(`
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(getValue:(BOOL)flag) {}
RCT_REMAP_BLOCKING_SYNCHRONOUS_METHOD(syncValue, readValue:(double)value) {}
RCT_REMAP_METHOD(fetch, load:(NSDictionary *)input) {}
RCT_EXPORT_VIEW_PROPERTY(binding, NSDictionary)
RCT_REMAP_VIEW_PROPERTY(title, label.text, NSString)
RCT_CUSTOM_VIEW_PROPERTY(resizeMode, NSString, TokenView) {}
RCT_EXPORT_SHADOW_PROPERTY(width, NSNumber)
RCT_REMAP_SHADOW_PROPERTY(height, layout.height, NSNumber)
RCT_CUSTOM_SHADOW_PROPERTY(margin, NSNumber, ShadowView) {}
`),
  )[0];
  assert.equal(a.declarations.filter((d) => d.synchronous).length, 2);
  assert.equal(
    a.declarations.find((d) => d.jsName === "syncValue").selector,
    "readValue:",
  );
  assert.equal(
    a.declarations.find((d) => d.jsName === "title").keyPath,
    "label.text",
  );
  assert.equal(
    a.declarations.find((d) => d.jsName === "resizeMode").viewClass,
    "TokenView",
  );
  assert.equal(a.declarations.filter((d) => d.target === "shadow").length, 3);
});
test("actual image native module and view module are distinct and view properties are guarded", () => {
  const file = "packages/foundation-native-image/ios/FoundationImage.mm",
    text = source(file);
  const original = extractObjCBridges(text);
  assert.deepEqual(
    original.map((x) => x.module),
    ["FoundationImage", "FoundationImageView"],
  );
  for (const [before, after] of [
    ["binding,NSDictionary", "changedBinding,NSDictionary"],
    [
      "resizeMode,NSString,FoundationImageTokenView",
      "resizeMode,NSNumber,FoundationImageTokenView",
    ],
  ]) {
    const pattern = declarationPattern(before);
    assert.equal([...text.matchAll(pattern)].length, 1);
    assert.notDeepEqual(
      extractObjCBridges(text.replace(pattern, after)),
      original,
    );
  }
});
test("source variants can share module identity without conflating registrations", () => {
  const catalog = readCatalog();
  const pkg = catalog.packages.find(
    (p) => p.name === "@foundation/native-permissions",
  );
  const actual = collectNativeBridgeContract({ catalog: { packages: [pkg] } });
  assert.equal(actual.sources.length, 2);
  assert.equal(
    actual.sources[0].implementations[0].module,
    actual.sources[1].implementations[0].module,
  );
});
test("implicit module name is bound to actual implementation class", () => {
  const result = extractObjCBridges(
    "@implementation AutoModule\nRCT_EXPORT_MODULE()\n@end",
  );
  assert.equal(result[0].module, "AutoModule");
  assert.equal(result[0].declarations[0].name, null);
});
for (const [name, body] of [
  [
    "duplicate method JS name",
    "RCT_EXPORT_METHOD(read:(BOOL)x) {} RCT_REMAP_METHOD(read, other:(BOOL)x) {}",
  ],
  ["duplicate module", "RCT_EXPORT_MODULE(Example)"],
  [
    "duplicate view property",
    "RCT_EXPORT_VIEW_PROPERTY(title, NSString) RCT_CUSTOM_VIEW_PROPERTY(title, NSString, View) {}",
  ],
  ["unknown RN export macro", "RCT_EXPORT_FUTURE_METHOD(read)"],
  ["missing method signature", "RCT_EXPORT_METHOD()"],
  ["missing method parameter type", "RCT_EXPORT_METHOD(read:x)"],
  ["missing parameter name", "RCT_EXPORT_METHOD(read:(BOOL))"],
  ["extra method arguments", "RCT_EXPORT_METHOD(read:(BOOL)x, extra)"],
  ["multiple parameter types", "RCT_EXPORT_METHOD(read:(BOOL, double)x)"],
  ["empty remap argument", "RCT_REMAP_METHOD(, read:(BOOL)x)"],
  ["invalid module argument", 'RCT_EXPORT_MODULE("Name")'],
  ["macro missing parentheses", "RCT_EXPORT_METHOD read"],
  ["incomplete macro", "RCT_EXPORT_METHOD(read:(BOOL)x"],
  ["mismatched macro delimiters", "RCT_EXPORT_METHOD(read:(BOOL]x)"],
  [
    "unclosed generic type",
    "RCT_EXPORT_METHOD(read:(NSDictionary<NSString *)x)",
  ],
  ["declaration hidden in define", "#define WRAPPER RCT_EXPORT_METHOD(read)"],
])
  test("fail closed: " + name, () =>
    assert.throws(
      () => extractObjCBridges(wrap(body)),
      /Native bridge contract:/,
    ),
  );
for (const [name, text] of [
  ["macro outside implementation", "RCT_EXPORT_MODULE(Example)"],
  [
    "method without module registration",
    "@implementation Example RCT_EXPORT_METHOD(read) {} @end",
  ],
  [
    "duplicate implementation",
    "@implementation Example @end @implementation Example @end",
  ],
  [
    "duplicate source module",
    wrap("") + "\n@implementation Other RCT_EXPORT_MODULE(Example) @end",
  ],
  [
    "unterminated implementation",
    "@implementation Example RCT_EXPORT_MODULE(Example)",
  ],
  ["unterminated string", 'const char *x = "RCT_EXPORT_METHOD(fake)'],
  ["unterminated comment", "/* RCT_EXPORT_METHOD(fake)"],
  [
    "unterminated raw string",
    'const char *x = R"TAG(RCT_EXPORT_METHOD(fake)";',
  ],
])
  test("fail closed: " + name, () =>
    assert.throws(() => extractObjCBridges(text), /Native bridge contract:/),
  );
test("duplicate catalog files fail closed", () => {
  const pkg = readCatalog().packages.find(
    (p) => p.name === "@foundation/native-http",
  );
  assert.throws(
    () =>
      collectNativeBridgeContract({
        catalog: {
          packages: [
            {
              ...pkg,
              nativeFiles: [
                ...pkg.nativeFiles,
                pkg.nativeFiles.find(
                  (f) => f.startsWith("ios/") && /\.(?:h|m|mm)$/.test(f),
                ),
              ],
            },
          ],
        },
      }),
    /Duplicate catalog native source/,
  );
});
