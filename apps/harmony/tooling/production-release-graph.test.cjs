const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const {
  verifyProductionReleaseGraph,
} = require("./verify-production-release-graph.cjs");
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
function fixture(t) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "production-release-graph-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const graph = (keys) => Object.fromEntries(keys.map((k) => [k, hash(k)]));
  const rows = {
    "production.graph.json": graph([
      "index.production.js",
      "release/ReleaseModuleRegistry.js",
      "node_modules/react/index.js",
    ]),
    "module-a.graph.json": graph(["release/module-a.js"]),
    "module-a.external.json": graph([
      "release/ReleaseModuleRegistry.js",
      "node_modules/react/index.js",
    ]),
    "module-b.graph.json": graph(["release/module-b.js"]),
    "module-b.external.json": graph([
      "release/module-a.js",
      "release/ReleaseModuleRegistry.js",
    ]),
  };
  return {
    rows,
    verify() {
      for (const [n, v] of Object.entries(rows))
        fs.writeFileSync(path.join(dir, n), JSON.stringify(v));
      return verifyProductionReleaseGraph(dir);
    },
  };
}
test("actual graph gate resolves B through A and both deltas through production-owned shared modules", (t) => {
  const f = fixture(t);
  assert.equal(f.verify().modules.length, 2);
});
for (const [name, mutate, error] of [
  [
    "missing shared native component registry",
    (r) =>
      delete r["production.graph.json"]["release/ReleaseModuleRegistry.js"],
    /embedded-owner/,
  ],
  [
    "missing shared dependency",
    (r) => delete r["production.graph.json"]["node_modules/react/index.js"],
    /missing-dependency/,
  ],
  [
    "different module identity",
    (r) =>
      (r["module-b.external.json"]["release/module-a.js"] = "0".repeat(64)),
    /module-id/,
  ],
  [
    "duplicate base implementation in remote",
    (r) =>
      (r["module-a.graph.json"]["node_modules/react/index.js"] = hash(
        "node_modules/react/index.js",
      )),
    /duplicate-owner/,
  ],
  [
    "internal entry imported by production",
    (r) =>
      (r["production.graph.json"]["release/base.js"] = hash("release/base.js")),
    /embedded-owner/,
  ],
])
  test("graph gate rejects " + name, (t) => {
    const f = fixture(t);
    mutate(f.rows);
    assert.throws(() => f.verify(), error);
  });
