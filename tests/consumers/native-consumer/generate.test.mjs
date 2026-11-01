import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import {
  generate,
  parseArgs,
} from "../../../tools/native-consumer/generate.mjs";

function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-shell-test-"));
  try {
    return fn({
      destination: path.join(root, "app"),
      name: "ConsumerA",
      "application-id": "org.example.consumera",
      package: "0.1.0-next.0",
      registry: "https://packages.example.test/",
      root,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test("two identity shells contain registration and installed package references without core implementation", () =>
  fixture((options) => {
    for (const name of ["ConsumerA", "ConsumerB"]) {
      const destination = path.join(options.root, name);
      const result = generate({
        ...options,
        destination,
        name,
        "application-id": "org.example." + name.toLowerCase(),
      });
      const manifest = JSON.parse(
        fs.readFileSync(path.join(destination, "package.json")),
      );
      assert.equal(
        manifest.dependencies["@foundation/connectivity"],
        "0.1.0-next.0",
      );
      assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
        "@foundation/connectivity",
        "react",
        "react-native",
        "react-native-url-polyfill",
      ]);
      assert.equal(manifest.dependencies["react-native-url-polyfill"], "4.0.0");
      assert.equal(result.nativeRuntimeVerified, false);
      assert.match(
        fs.readFileSync(
          path.join(destination, "ios", name + ".xcodeproj/project.pbxproj"),
          "utf8",
        ),
        new RegExp(
          "PRODUCT_BUNDLE_IDENTIFIER = org.example." + name.toLowerCase(),
        ),
      );
      assert.match(
        fs.readFileSync(path.join(destination, "index.js"), "utf8"),
        new RegExp(name),
      );
      assert.equal(
        result.files.some((f) =>
          /FoundationConnectivity\.(kt|mm|ets)$/.test(f),
        ),
        false,
      );
    }
  }));
test("existing destination remains byte-identical", () =>
  fixture((options) => {
    fs.mkdirSync(options.destination);
    fs.writeFileSync(path.join(options.destination, "sentinel"), "keep");
    assert.throws(() => generate(options), /already exists/);
    assert.equal(
      fs.readFileSync(path.join(options.destination, "sentinel"), "utf8"),
      "keep",
    );
  }));
test("identities and option injection fail before creating output", () =>
  fixture((options) => {
    for (const patch of [
      { "application-id": "org.example.a';oops" },
      { name: "../Escape" },
      { "application-id": "org.class.app" },
      { platforms: "android,android" },
      { platforms: "windows" },
    ]) {
      assert.throws(() => generate({ ...options, ...patch }));
      assert.equal(fs.existsSync(options.destination), false);
    }
    assert.throws(
      () => parseArgs(["--name", "One", "--name", "Two"]),
      /duplicate/,
    );
    assert.throws(() => parseArgs(["--unknown", "x"]), /Invalid/);
  }));
test("rejects relative paths, ranges, directory packages and embedded registry credentials", () =>
  fixture((options) => {
    for (const patch of [
      { destination: "relative" },
      { package: "^0.1.0" },
      { package: options.root },
      { registry: "https://user:secret@example.test" },
      { package: "0.1.0", registry: undefined },
    ])
      assert.throws(() => generate({ ...options, ...patch }));
    assert.equal(fs.existsSync(options.destination), false);
  }));
test("rejects repository destinations including symlink parents", () =>
  fixture((options) => {
    const repository = path.resolve(import.meta.dirname, "../../..");
    const linked = path.join(options.root, "linked");
    fs.symlinkSync(repository, linked);
    assert.throws(
      () =>
        generate({
          ...options,
          destination: path.join(linked, "consumer-must-not-exist"),
        }),
      /outside/,
    );
  }));
test("tarball dependency records canonical absolute path and can select one platform", () =>
  fixture((options) => {
    const archive = path.join(options.root, "input.tgz");
    fs.writeFileSync(archive, "test fixture, not installed");
    const result = generate({
      ...options,
      package: archive,
      platforms: "android",
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(result.destination, "package.json")),
    );
    assert.equal(
      manifest.dependencies["@foundation/connectivity"],
      "file:" + fs.realpathSync(archive),
    );
    assert.equal(fs.existsSync(path.join(result.destination, "ios")), false);
  }));

test("Federation emits thin public factory configuration and both independent identities", () =>
  fixture((options) => {
    for (const name of ["ConsumerA", "ConsumerB"]) {
      const destination = path.join(options.root, name + "Federation");
      const result = generate({
        ...options,
        name,
        destination,
        "application-id": "org.example." + name.toLowerCase(),
        bundler: "federation",
        "federation-package": "0.1.0-next.0",
        "core-package": "0.1.0-next.0",
      });
      const read = (file) =>
        fs.readFileSync(path.join(destination, file), "utf8");
      const manifest = JSON.parse(read("package.json"));
      assert.equal(
        manifest.devDependencies["@foundation/federation-build"],
        "0.1.0-next.0",
      );
      assert.equal(manifest.dependencies["@foundation/core"], "0.1.0-next.0");
      assert.equal(manifest.dependencies["@callstack/repack"], "5.4.2");
      assert.equal(manifest.dependencies["@swc/helpers"], "0.5.23");
      assert.equal(
        manifest.dependencies["@module-federation/enhanced"],
        "2.9.1",
      );
      assert.equal(manifest.devDependencies["@rspack/core"], "2.2.6");
      assert.equal(
        manifest.devDependencies["@module-federation/rspack"],
        "2.9.1",
      );
      assert.match(manifest.scripts.start, /--config rspack\.config\.mjs/);
      assert.match(
        read("rspack.config.mjs"),
        /import \{ createFederationConfig \} from "@foundation\/federation-build"/,
      );
      assert.doesNotMatch(
        read("rspack.config.mjs"),
        /createFederationShared|strictVersion|shared:|ModuleFederationPlugin/,
      );
      assert.match(
        read("react-native.config.cjs"),
        /@callstack\/repack\/commands/,
      );
      assert.match(
        read("android/app/build.gradle"),
        /bundleCommand = 'bundle'/,
      );
      assert.match(
        read("android/app/build.gradle"),
        /bundleConfig = file\('\.\.\/\.\.\/rspack\.config\.mjs'\)/,
      );
      assert.match(
        read("ios/.xcode.env"),
        /CLI_PATH=.*@react-native-community\/cli\/build\/bin\.js/,
      );
      assert.match(
        read("ios/.xcode.env"),
        /BUNDLE_COMMAND=bundle\nexport BUNDLE_CONFIG=rspack.config.mjs/,
      );
      assert.equal(
        fs.existsSync(path.join(destination, "metro.config.cjs")),
        false,
      );
      assert.match(
        read("federation/host.js"),
        new RegExp('registerComponent\\("' + name + '"'),
      );
      assert.match(
        read("federation/host.js"),
        /remote\.foundationModuleIdentity !== declaration\.remote\.identity/,
      );
      assert.match(read("federation/remote.js"), /from "@foundation\/core"/);
      assert.equal(
        JSON.parse(read("federation/modules.json")).remote.name,
        name + "Remote",
      );
      assert.equal(result.bundler, "federation");
      assert.equal(result.nativeRuntimeVerified, false);
    }
  }));

test("Federation rejects missing or ambiguous dependencies and Harmony before output creation", () =>
  fixture((options) => {
    const valid = {
      ...options,
      bundler: "federation",
      "federation-package": "0.1.0-next.0",
      "core-package": "0.1.0-next.0",
    };
    for (const patch of [
      { "federation-package": undefined },
      { "core-package": undefined },
      { "federation-package": "^0.1.0" },
      { "core-package": "latest" },
      { "federation-package": "../local.tgz" },
      { "core-package": options.root },
      { platforms: "harmony" },
      { bundler: "other" },
      { bundler: "metro" },
    ]) {
      assert.throws(() => generate({ ...valid, ...patch }));
      assert.equal(fs.existsSync(options.destination), false);
    }
  }));

test("explicit Metro option preserves all default output bytes", () =>
  fixture((options) => {
    const first = generate(options);
    const second = generate({
      ...options,
      destination: options.destination + "Explicit",
      bundler: "metro",
    });
    assert.deepEqual(second.files, first.files);
    for (const file of first.files)
      assert.deepEqual(
        fs.readFileSync(path.join(first.destination, file)),
        fs.readFileSync(path.join(second.destination, file)),
      );
  }));

test("Federation records canonical tarballs independently without workspace references", () =>
  fixture((options) => {
    const archive = path.join(options.root, "dependency.tgz");
    fs.writeFileSync(archive, "generation-only fixture, not installed");
    const result = generate({
      ...options,
      bundler: "federation",
      "federation-package": archive,
      "core-package": archive,
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(result.destination, "package.json")),
    );
    assert.equal(
      manifest.dependencies["@foundation/core"],
      "file:" + fs.realpathSync(archive),
    );
    assert.equal(
      manifest.devDependencies["@foundation/federation-build"],
      "file:" + fs.realpathSync(archive),
    );
  }));

test("Harmony uses separate exact RN profile and replaces actual static template tokens", () =>
  fixture((options) => {
    const har = path.join(options.root, "fixture.har");
    fs.writeFileSync(har, "test input, not an installable HAR");
    assert.throws(
      () => generate({ ...options, platforms: "android,harmony" }),
      /independent RN/,
    );
    assert.throws(
      () => generate({ ...options, platforms: "harmony" }),
      /rnoh-har/,
    );
    const result = generate({
      ...options,
      platforms: "harmony",
      "rnoh-har": har,
      "connectivity-har": har,
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(result.destination, "package.json")),
    );
    assert.equal(manifest.dependencies["react-native"], "0.84.1");
    assert.equal(
      manifest.dependencies["@react-native-oh/react-native-harmony"],
      "0.84.4",
    );
    assert.equal(
      fs.existsSync(path.join(result.destination, "android")),
      false,
    );
    assert.match(
      fs.readFileSync(
        path.join(
          result.destination,
          "harmony/entry/src/main/ets/pages/Index.ets",
        ),
        "utf8",
      ),
      /appKey: 'ConsumerA'/,
    );
    // Device regression: loading inside onSetUp raced RNApp's completion subscription
    // and left the Surface hidden even though the bundle executed successfully.
    const harmonyPage = fs.readFileSync(
      path.join(
        result.destination,
        "harmony/entry/src/main/ets/pages/Index.ets",
      ),
      "utf8",
    );
    assert.match(
      harmonyPage,
      /jsBundleProvider:\s*new ResourceJSBundleProvider\(/,
    );
    assert.doesNotMatch(harmonyPage, /onSetUp\s*:|\.runJSBundle\s*\(/);
    assert.doesNotMatch(
      fs.readFileSync(
        path.join(result.destination, "harmony/oh-package.json5"),
        "utf8",
      ),
      /__RNOH_HAR__/,
    );
  }));

test("optional Harmony Lifecycle HAR owns one delegate and thin native callbacks without copying state", () =>
  fixture((options) => {
    const har = path.join(options.root, "fixture.har");
    fs.writeFileSync(har, "explicit HAR fixture; no native build claim");
    assert.throws(
      () => generate({ ...options, "lifecycle-har": har }),
      /requires --platforms harmony/,
    );
    assert.throws(
      () =>
        generate({
          ...options,
          platforms: "harmony",
          "rnoh-har": har,
          "connectivity-har": har,
          "lifecycle-har": "relative.har",
        }),
      /lifecycle-har/,
    );
    const result = generate({
      ...options,
      platforms: "harmony",
      "rnoh-har": har,
      "connectivity-har": har,
      "lifecycle-har": har,
    });
    const read = (rel) =>
      fs.readFileSync(path.join(result.destination, "harmony", rel), "utf8");
    assert.match(read("oh-package.json5"), /@foundation\/native-lifecycle/);
    assert.equal(
      read("entry/src/main/ets/PackageProvider.ets").split(
        "new FoundationLifecyclePackage(ctx)",
      ).length - 1,
      1,
    );
    assert.equal(
      read("entry/src/main/cpp/PackageProvider.cpp").split(
        "std::make_shared<foundation::lifecycle::LifecyclePackage>(ctx)",
      ).length - 1,
      1,
    );
    const ability = read("entry/src/main/ets/entryability/EntryAbility.ets"),
      page = read("entry/src/main/ets/pages/Index.ets");
    assert.match(
      ability,
      /HostLifecycle\.registerStage\(this.context, stage\)/,
    );
    assert.match(
      ability,
      /HostLifecycle\.ability\(this.context, false\); super\.onBackground\(\)/,
    );
    assert.match(
      ability,
      /HostLifecycle\.unregisterStage\(this.context, stage\)/,
    );
    assert.match(page, /@Watch\('lifecycleContextChanged'\)/);
    assert.match(page, /HostLifecycle\.attachPage\(next, this\)/);
    assert.match(
      page,
      /HostLifecycle\.detachPage\(this.lifecycleContext, this\)/,
    );
    for (const code of [ability, page])
      assert.doesNotMatch(
        code,
        /class HostLifecycle|owners:\s*Map|processId:|BootCoordinator|ScanSession/,
      );
    for (const file of result.files)
      assert.doesNotMatch(
        fs.readFileSync(path.join(result.destination, file), "utf8"),
        /__[A-Z][A-Z_]+__/,
      );
  }));

test("no Lifecycle option retains original Harmony native callback-free shell", () =>
  fixture((options) => {
    const har = path.join(options.root, "fixture.har");
    fs.writeFileSync(har, "fixture");
    const result = generate({
      ...options,
      platforms: "harmony",
      "rnoh-har": har,
      "connectivity-har": har,
    });
    const read = (rel) =>
      fs.readFileSync(path.join(result.destination, "harmony", rel), "utf8");
    assert.equal(
      read("entry/src/main/ets/entryability/EntryAbility.ets"),
      "import { RNAbility } from '@rnoh/react-native-openharmony';\nexport default class EntryAbility extends RNAbility {\n  protected override getPagePath(): string { return 'pages/Index'; }\n}\n",
    );
    assert.doesNotMatch(
      read("entry/src/main/ets/pages/Index.ets"),
      /HostLifecycle|lifecycleContext|@Watch/,
    );
    assert.doesNotMatch(read("oh-package.json5"), /native-lifecycle/);
  }));

test("generated Harmony native callbacks execute against the actual shared HAR admission class", () =>
  fixture((options) => {
    const har = path.join(options.root, "fixture.har");
    fs.writeFileSync(har, "fixture");
    const result = generate({
      ...options,
      platforms: "harmony",
      "rnoh-har": har,
      "connectivity-har": har,
      "lifecycle-har": har,
    });
    const strip = (raw) =>
      stripTypeScriptTypes(
        raw
          .replace(/^import[^;]+;\s*/gm, "")
          .replace(/\bexport\s+default\s+|\bexport\s+/g, ""),
        { mode: "transform" },
      );
    const actual = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../packages/foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets",
      ),
      "utf8",
    );
    const window = {
      WindowStageEventType: { SHOWN: 1, ACTIVE: 2, INACTIVE: 3, HIDDEN: 4 },
    };
    const L = Function(
      "UITurboModule",
      "util",
      "window",
      strip(actual) + ";return HostLifecycle;",
    )(class {}, { generateRandomUUID: () => "actual-process" }, window);
    const context = { abilityInfo: { name: "EntryAbility" } };
    const events = [];
    let page;
    class RNAbility {
      constructor() {
        this.context = context;
      }
      onWindowStageCreate() {}
      onWindowStageWillDestroy() {
        events.push("super-destroy");
        assert.throws(() => L.capture(context, page), /E_BACKGROUND/);
      }
      onForeground() {}
      onBackground() {
        events.push("super-background");
        assert.throws(() => L.capture(context, page), /E_BACKGROUND/);
      }
      onMemoryLevel() {}
    }
    const abilitySource = fs.readFileSync(
      path.join(
        result.destination,
        "harmony/entry/src/main/ets/entryability/EntryAbility.ets",
      ),
      "utf8",
    );
    const Ability = Function(
      "RNAbility",
      "HostLifecycle",
      "window",
      strip(abilitySource) + ";return EntryAbility;",
    )(RNAbility, L, window);
    let pageSource =
      fs
        .readFileSync(
          path.join(
            result.destination,
            "harmony/entry/src/main/ets/pages/Index.ets",
          ),
          "utf8",
        )
        .split("  build() {")[0] + "}";
    pageSource = pageSource
      .replace(/^@Entry\s*$/gm, "")
      .replace(/^@Component\s*$/gm, "")
      .replace("struct Index", "class Index")
      .replace(/@StorageLink\('[^']+'\)\s*/g, "")
      .replace(/@Watch\('[^']+'\)\s*/g, "");
    const Page = Function(
      "HostLifecycle",
      strip(pageSource) + ";return Index;",
    )(L);
    page = new Page();
    page.ctx = { uiAbilityContext: context };
    page.aboutToAppear();
    const stage = {
      listeners: new Set(),
      on(n, f) {
        this.listeners.add(f);
      },
      off(n, f) {
        this.listeners.delete(f);
      },
      getMainWindowSync() {
        return { isWindowShowing: () => true, isFocused: () => true };
      },
    };
    const ability = new Ability();
    ability.onWindowStageCreate(stage);
    ability.onForeground();
    const lease = L.capture(context, page);
    L.assert(lease);
    ability.onBackground();
    assert.deepEqual(events, ["super-background"]);
    assert.throws(() => L.assert(lease), /E_BACKGROUND/);
    ability.onForeground();
    for (const f of stage.listeners) f(2);
    const replacement = L.capture(context, page);
    page.aboutToDisappear();
    assert.throws(() => L.assert(replacement), /E_BACKGROUND/);
    page.aboutToAppear();
    L.assert(L.capture(context, page));
    ability.onWindowStageWillDestroy();
    assert.equal(stage.listeners.size, 0);
    assert.deepEqual(events, ["super-background", "super-destroy"]);
    // Actual watch callback revokes the old page before attaching a replacement context.
    page.ctx = { uiAbilityContext: { abilityInfo: { name: "OtherAbility" } } };
    page.lifecycleContextChanged();
    assert.throws(() => L.capture(context, page), /E_BACKGROUND/);
  }));

test("optional Harmony Security and Files binary HAR inputs pair exact packages and overrides", () =>
  fixture((options) => {
    const har = path.join(options.root, "security.har");
    fs.writeFileSync(har, "HAR input fixture only");
    const common = {
      ...options,
      platforms: "harmony",
      "rnoh-har": har,
      "connectivity-har": har,
    };
    assert.throws(
      () => generate({ ...options, "security-har": har, "files-har": har }),
      /require --platforms harmony/,
    );
    assert.throws(
      () => generate({ ...common, "security-har": har }),
      /together/,
    );
    assert.throws(() => generate({ ...common, "files-har": har }), /together/);
    assert.throws(
      () =>
        generate({
          ...common,
          "security-har": har,
          "files-har": "relative.har",
        }),
      /files-har/,
    );
    for (const lifecycle of [false, true]) {
      const destination = path.join(
        options.root,
        lifecycle ? "combined" : "security",
      );
      generate({
        ...common,
        destination,
        "security-har": har,
        "files-har": har,
        ...(lifecycle ? { "lifecycle-har": har } : {}),
      });
      const read = (f) =>
          fs.readFileSync(path.join(destination, "harmony", f), "utf8"),
        ets = read("entry/src/main/ets/PackageProvider.ets"),
        cpp = read("entry/src/main/cpp/PackageProvider.cpp");
      for (const name of ["Security", "Files"]) {
        assert.equal(
          ets.split("new Foundation" + name + "Package(ctx)").length - 1,
          1,
        );
        assert.equal(
          cpp.split(
            "foundation::" + name.toLowerCase() + "::" + name + "Package>(ctx)",
          ).length - 1,
          1,
        );
      }
      assert.equal(
        ets.includes("new FoundationLifecyclePackage(ctx)"),
        lifecycle,
      );
      const dependencies = read("oh-package.json5");
      assert.match(dependencies, /@foundation\/native-security/);
      assert.equal(
        dependencies.split('"@foundation/native-files"').length - 1,
        2,
      );
      assert.doesNotMatch(dependencies, /__[A-Z_]+__/);
      for (const file of [
        "entry/src/main/ets/PackageProvider.ets",
        "entry/src/main/cpp/PackageProvider.cpp",
      ])
        assert.doesNotMatch(
          read(file),
          /class FoundationSecurity|class Huks|FoundationBoot|claimReleaseRealm|hostSecurityErrorFactory/,
        );
      assert.match(
        fs.readFileSync(path.join(destination, "README.md"), "utf8"),
        /default FoundationSecurityError/,
      );
    }
  }));
