const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "../../../.."),
  repository = path.resolve(root, "../..");
const localRequire = createRequire(path.join(root, "package.json"));
const { resolvedResource } = require(
  path.join(root, "tooling/resource-paths.cjs"),
);
const artifactTests =
  process.env.FOUNDATION_HARMONY_RESOURCE_ARTIFACT_TESTS === "1";
const raw = path.join(root, "harmony/entry/src/main/resources/rawfile"),
  sha = (b) => createHash("sha256").update(b).digest("hex");
test("Harmony font/OFL/static PNG preserve the same reviewed original bytes", () => {
  for (const [source, copy] of [
    [
      "StintUltraCondensed-Regular.ttf",
      "harmony/entry/src/main/resources/rawfile/fonts/StintUltraCondensed-Regular.ttf",
    ],
    [
      "OFL.txt",
      "harmony/entry/src/main/resources/rawfile/fonts/StintUltraCondensed-OFL.txt",
    ],
    ["foundation-sample.png", "modules/assets/foundation-sample.png"],
  ])
    assert.deepEqual(
      fs.readFileSync(path.join(root, copy)),
      fs.readFileSync(
        path.join(repository, "packages/foundation-ui/assets", source),
      ),
    );
});
test(
  "actual installed RNOH resolver consumes Metro metadata and maps to existing rawfile PNG for single and shared base",
  { skip: !artifactTests },
  () => {
    const source = fs.readFileSync(
      path.join(root, "modules/assets/foundation-sample.png"),
    );
    for (const file of ["bundle.harmony.js", "modules/base.bundle.js"]) {
      const record = resolvedResource(path.join(raw, file));
      assert.equal(
        record.nativeLocator,
        "resource://RAWFILE/assets/modules/assets/foundation-sample.png",
      );
      assert.equal(
        sha(
          fs.readFileSync(
            path.join(root, "harmony/entry/src/main", record.hapMember),
          ),
        ),
        sha(source),
      );
    }
  },
);
test(
  "A/B reference the actual shared ResourceSample and asset owner rather than duplicate React/RN/resources",
  { skip: !artifactTests },
  () => {
    const maps = Object.fromEntries(
      ["base", "a", "b"].map((name) => [
        name,
        JSON.parse(
          fs.readFileSync(
            path.join(root, ".module-build", name + ".json"),
            "utf8",
          ),
        ),
      ]),
    );
    assert.ok(Object.hasOwn(maps.base, "modules/ResourceSample.js"));
    assert.ok(Object.hasOwn(maps.base, "modules/assets/foundation-sample.png"));
    for (const name of ["a", "b"]) {
      assert.ok(Object.hasOwn(maps[name], "modules/" + name + ".js"));
      assert.ok(
        Object.keys(maps[name]).every((p) => !Object.hasOwn(maps.base, p)),
      );
    }
  },
);
test("real resource caller uses the same actual ArkTS font map and stays image-pending until an explicit native event", async () => {
  const babel = localRequire("@babel/core"),
    mobile = createRequire(path.join(repository, "apps/mobile/package.json")),
    React = mobile("react"),
    { create, act } = mobile("react-test-renderer"),
    module = { exports: {} };
  const code = babel.transformFileSync(
    path.join(root, "modules/ResourceSample.js"),
    {
      babelrc: false,
      configFile: false,
      presets: [localRequire.resolve("@react-native/babel-preset")],
    },
  ).code;
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require(name) {
      if (name === "react" || name === "react/jsx-runtime") return mobile(name);
      if (name === "react-native")
        return { View: "View", Text: "Text", Image: "Image" };
      if (name === "./assets/foundation-sample.png") return 42;
      return localRequire(name);
    },
  });
  const nativeModule = { exports: {} },
    nativeCode = babel.transformSync(
      fs.readFileSync(
        path.join(
          root,
          "harmony/entry/src/internal/ets/foundation/DiagnosticResources.ets",
        ),
        "utf8",
      ),
      {
        filename: "DiagnosticResources.ts",
        babelrc: false,
        configFile: false,
        presets: [localRequire.resolve("@react-native/babel-preset")],
      },
    ).code;
  vm.runInNewContext(nativeCode, {
    module: nativeModule,
    exports: nativeModule.exports,
    $rawfile: (p) => ({ params: [p] }),
  });
  const nativeMap = nativeModule.exports.getDiagnosticFontResources();
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let tree;
  try {
    await act(async () => {
      tree = create(
        React.createElement(module.exports.ResourceSample, {
          label: "actual-caller-test",
        }),
      );
    });
    const custom = tree.root
      .findAllByType("Text")
      .find((n) => n.props.style?.fontFamily);
    assert.equal(
      nativeMap[custom.props.style.fontFamily].params[0],
      "fonts/StintUltraCondensed-Regular.ttf",
    );
    const text = () =>
      tree.root
        .findAllByType("Text")
        .map((n) => n.props.children)
        .join(" ");
    assert.match(text(), /Image load pending/);
    assert.doesNotMatch(text(), /onLoad observed/);
    await act(async () => tree.root.findByType("Image").props.onLoad());
    assert.match(text(), /onLoad observed/);
    await act(async () => tree.root.findByType("Image").props.onError());
    assert.match(text(), /image load failed/);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});
