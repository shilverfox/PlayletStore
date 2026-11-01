import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
import { generate } from "../../../tools/native-consumer/generate.mjs";
const root = path.resolve(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);
const firstImport = 'import "react-native-url-polyfill/auto";\n';

test("all generated mobile and Harmony host profiles install exact URL polyfill before entry consumers", () => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-url-profile-"),
  );
  try {
    // Source-generation file ports only, not HAR binaries or native validation.
    const har = path.join(temporary, "source-generation-port.har");
    fs.writeFileSync(har, "source-generation-only-not-a-HAR");
    const common = {
      name: "UrlHost",
      "application-id": "org.foundation.urlhost",
      registry: "https://packages.example.test",
    };
    const cases = [
      {
        base: "connectivity",
        package: "0.1.0-next.2",
        platforms: "android,ios",
      },
      {
        base: "connectivity",
        package: "0.1.0-next.2",
        platforms: "android,ios",
        bundler: "federation",
        "federation-package": "0.1.0-next.2",
        "core-package": "0.1.0-next.0",
      },
      { base: "foundation", platforms: "android,ios" },
      { base: "foundation", platforms: "android,ios", bundler: "federation" },
      {
        base: "connectivity",
        package: "0.1.0-next.2",
        platforms: "harmony",
        "rnoh-har": har,
        "connectivity-har": har,
      },
      {
        base: "foundation",
        platforms: "harmony",
        "rnoh-har": har,
        "boot-har": har,
        "session-har": har,
        "http-har": har,
        "security-har": har,
        "files-har": har,
      },
    ];
    for (const [index, mode] of cases.entries()) {
      const destination = path.join(temporary, "app-" + index);
      generate({ ...common, ...mode, destination });
      const manifest = JSON.parse(
        fs.readFileSync(path.join(destination, "package.json"), "utf8"),
      );
      assert.equal(manifest.dependencies["react-native-url-polyfill"], "4.0.0");
      assert.ok(
        fs
          .readFileSync(path.join(destination, "index.js"), "utf8")
          .startsWith(firstImport),
      );
      if (mode.bundler === "federation") {
        for (const file of ["federation/bootstrap.js", "federation/host.js"])
          assert.ok(
            fs
              .readFileSync(path.join(destination, file), "utf8")
              .startsWith(firstImport),
          );
        assert.doesNotMatch(
          fs.readFileSync(
            path.join(destination, "federation/remote.js"),
            "utf8",
          ),
          /react-native-url-polyfill/,
        );
      } else
        assert.equal(
          fs.existsSync(path.join(destination, "federation/bootstrap.js")),
          false,
        );
      assert.doesNotMatch(
        fs.readFileSync(path.join(destination, "index.js"), "utf8"),
        /import\s+.*resource-host-v3/,
      );
    }
    const cli = JSON.parse(
      fs.readFileSync(
        path.join(root, "tools/native-consumer/package.json"),
        "utf8",
      ),
    );
    assert.equal(cli.dependencies["react-native-url-polyfill"], undefined);
    assert.equal(cli.dependencies["react-native"], undefined);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

const mobile = path.join(root, "apps/mobile/node_modules");
const nativePackage = path.join(mobile, "react-native/package.json");
const polyfillPackage = path.join(
  mobile,
  "react-native-url-polyfill/package.json",
);
test(
  "actual RN 0.84 URL rejects custom-scheme QR while actual polyfill4 auto restores roundtrip without weakening admission",
  {
    skip:
      (!fs.existsSync(nativePackage) || !fs.existsSync(polyfillPackage)) &&
      "Optional installed RN0.84/polyfill4 peers unavailable; pure generation checks still run",
  },
  () => {
    assert.equal(
      JSON.parse(fs.readFileSync(nativePackage, "utf8")).version,
      "0.84.0",
    );
    assert.equal(
      JSON.parse(fs.readFileSync(polyfillPackage, "utf8")).version,
      "4.0.0",
    );
    const babel = require("@babel/core");
    const flow = require.resolve("@babel/plugin-transform-flow-strip-types"),
      modules = require.resolve("@babel/plugin-transform-modules-commonjs");
    // New realm deliberately excludes Node URL. The actual RN and polyfill files
    // execute unchanged after Babel Flow/ESM transforms, with explicit native ports.
    const context = vm.createContext({
      URL: undefined,
      URLSearchParams: undefined,
      console: { warn() {}, log() {} },
    });
    let constantsReads = 0;
    const blob = {
      getConstants() {
        constantsReads++;
        return { BLOB_URI_SCHEME: "blob", BLOB_URI_HOST: "fixture" };
      },
    };
    const native = {
      Platform: { OS: "android", Version: 36 },
      NativeModules: { BlobModule: blob },
    };
    const cache = new Map();
    const evaluate = (filename) => {
      if (cache.has(filename)) return cache.get(filename).exports;
      const module = { exports: {} };
      cache.set(filename, module);
      if (filename.endsWith(".json")) {
        module.exports = JSON.parse(fs.readFileSync(filename, "utf8"));
        return module.exports;
      }
      const original = fs.readFileSync(filename, "utf8");
      const output = filename.endsWith(".ts")
        ? ts.transpileModule(original, {
            fileName: filename,
            compilerOptions: {
              module: ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
            },
          }).outputText
        : babel.transformSync(original, {
            filename,
            babelrc: false,
            configFile: false,
            plugins: [flow, modules],
          }).code;
      const localRequire = (id) => {
        if (id === "react-native") return native;
        if (id === "./NativeBlobModule")
          return { __esModule: true, default: blob };
        assert.ok(id.startsWith("."), "Unexpected external dependency: " + id);
        const base = path.resolve(path.dirname(filename), id);
        const resolved = [base, base + ".js", base + ".json"].find(
          (p) => fs.existsSync(p) && fs.statSync(p).isFile(),
        );
        assert.ok(resolved, "Missing actual source dependency");
        return evaluate(resolved);
      };
      vm.runInContext(
        "(function(require,module,exports){\n" + output + "\n})",
        context,
        { filename },
      )(localRequire, module, module.exports);
      return module.exports;
    };
    const rn = path.dirname(nativePackage),
      polyfill = path.dirname(polyfillPackage);
    const NativeURLSearchParams = evaluate(
      path.join(rn, "Libraries/Blob/URLSearchParams.js"),
    ).URLSearchParams;
    const NativeURL = evaluate(path.join(rn, "Libraries/Blob/URL.js")).URL;
    context.URLSearchParams = NativeURLSearchParams;
    context.URL = NativeURL;
    const sdk = evaluate(
      path.join(root, "packages/foundation-debug/src/index.ts"),
    );
    const address =
      "https://debug.fixture.test/v1/sessions/" +
      "a".repeat(32) +
      "?token=public-fixture";
    const link = sdk.createDebugLink(address);
    assert.equal(new NativeURL(link).hostname, "");
    assert.equal(
      new NativeURLSearchParams("url=a&url=b").getAll("url").length,
      2,
    );
    assert.throws(
      () => sdk.parseDebugLink(link, { enabled: true }),
      /Invalid debug link/,
    );
    evaluate(path.join(polyfill, "auto.js"));
    assert.notEqual(context.URL, NativeURL);
    assert.equal(
      context.REACT_NATIVE_URL_POLYFILL,
      "react-native-url-polyfill@4.0.0",
    );
    assert.equal(new context.URL(link).hostname, "session");
    assert.equal(sdk.parseDebugLink(link, { enabled: true }), address);
    assert.equal(
      sdk.parseDebugLink(sdk.createDebugLink(address), { enabled: true }),
      address,
    );
    for (const bad of [
      link + "&url=" + encodeURIComponent(address),
      link + "&unexpected=1",
      link.replace("://session", "://evil"),
      link.replace("://session", "://user:password@session"),
      link.replace("?url=", "/extra?url="),
      "foundation-debug://session?url=" +
        encodeURIComponent("https://user:password@debug.fixture.test/session"),
    ])
      assert.throws(() => sdk.parseDebugLink(bad, { enabled: true }));
    assert.equal(
      new context.URLSearchParams("url=a&url=b").getAll("url").length,
      2,
    );
    assert.ok(
      constantsReads >= 4,
      "Both actual sources used the Blob constants port",
    );
  },
);
