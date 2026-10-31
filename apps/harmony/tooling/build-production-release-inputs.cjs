const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { validateReleaseBuildLayout } = require("./build-release-modules.cjs");
const object = (value, keys) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== keys.sort().join(",")
  )
    throw Error("production-release-input-schema");
};
const id = (value) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) &&
  !["__proto__", "constructor", "prototype"].includes(value);
const uint = (value, min, max) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
async function buildProductionReleaseInputs(app) {
  const policy = JSON.parse(
      fs.readFileSync(
        path.join(app, "harmony/production/release-config.json"),
        "utf8",
      ),
    ),
    control = JSON.parse(
      fs.readFileSync(
        path.join(app, "harmony/production/release-control-config.json"),
        "utf8",
      ),
    ),
    layout = validateReleaseBuildLayout(
      JSON.parse(
        fs.readFileSync(path.join(app, "release/metro-layout.json"), "utf8"),
      ),
    );
  const { parseHarmonyReleasePolicy } = await import(
    pathToFileURL(
      path.join(app, "harmony/entry/src/main/js/HarmonyReleasePolicy.ts"),
    )
  );
  parseHarmonyReleasePolicy(policy);
  object(control, [
    "schemaVersion",
    "enabled",
    "scope",
    "declaration",
    "publicKeys",
    "maxTtlMs",
    "minForegroundReadyMs",
  ]);
  object(control.scope, [
    "appId",
    "environment",
    "channel",
    "platform",
    "audienceId",
  ]);
  if (
    control.schemaVersion !== 1 ||
    typeof control.enabled !== "boolean" ||
    control.enabled !== policy.enabled ||
    control.scope.platform !== "harmony" ||
    !id(control.scope.audienceId) ||
    ["appId", "environment", "channel"].some(
      (k) => control.scope[k] !== policy.scope[k],
    ) ||
    !uint(control.maxTtlMs, 1000, 86400000) ||
    !uint(control.minForegroundReadyMs, 1, 10000)
  )
    throw Error("production-release-control-scope");
  object(control.declaration, ["features", "modules", "protectedModules"]);
  const d = control.declaration;
  for (const list of [d.modules, d.protectedModules])
    if (
      !Array.isArray(list) ||
      list.length > 128 ||
      new Set(list).size !== list.length ||
      list.some((v) => !id(v))
    )
      throw Error("production-release-modules");
  if (
    layout.modules.some((m) => !d.modules.includes(m.moduleId)) ||
    d.protectedModules.some((v) => !d.modules.includes(v)) ||
    d.modules.some(
      (v) => v.startsWith("foundation-") && !d.protectedModules.includes(v),
    )
  )
    throw Error("production-release-protected");
  if (
    !d.features ||
    typeof d.features !== "object" ||
    Array.isArray(d.features) ||
    Object.keys(d.features).length > 128
  )
    throw Error("production-release-feature");
  for (const [name, f] of Object.entries(d.features)) {
    if (!id(name)) throw Error("production-release-feature");
    if (f.type === "boolean") {
      object(f, ["type", "default"]);
      if (typeof f.default !== "boolean")
        throw Error("production-release-feature");
    } else if (f.type === "number") {
      object(f, ["type", "default", "min", "max"]);
      if (
        ![f.default, f.min, f.max].every(Number.isFinite) ||
        f.min > f.max ||
        f.default < f.min ||
        f.default > f.max
      )
        throw Error("production-release-feature");
    } else if (f.type === "string") {
      object(f, ["type", "default", "values"]);
      if (
        !Array.isArray(f.values) ||
        f.values.length < 1 ||
        f.values.length > 64 ||
        new Set(f.values).size !== f.values.length ||
        f.values.some((v) => typeof v !== "string" || v.length > 256) ||
        !f.values.includes(f.default)
      )
        throw Error("production-release-feature");
    } else throw Error("production-release-feature");
  }
  if (
    !control.publicKeys ||
    typeof control.publicKeys !== "object" ||
    Array.isArray(control.publicKeys) ||
    Object.keys(control.publicKeys).length > 16 ||
    (control.enabled && !Object.keys(control.publicKeys).length)
  )
    throw Error("production-release-keys");
  for (const [key, value] of Object.entries(control.publicKeys)) {
    if (
      !id(key) ||
      typeof value !== "string" ||
      !value.length ||
      value.length > 8192 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
    )
      throw Error("production-release-keys");
    const parsed = crypto.createPublicKey({
      key: Buffer.from(value, "base64"),
      format: "der",
      type: "spki",
    });
    if (
      parsed.asymmetricKeyType !== "ec" ||
      parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    )
      throw Error("production-release-keys");
  }
  const dir = path.join(app, "harmony/entry/src/production/resources/rawfile");
  if (fs.lstatSync(dir).isSymbolicLink())
    throw Error("production-release-symlink");
  const output = {};
  for (const [name, value] of Object.entries({
    "harmony-release-config.json": policy,
    "harmony-release-control-config.json": control,
    "harmony-release-layout.json": layout,
  })) {
    const destination = path.join(dir, name);
    try {
      const st = fs.lstatSync(destination);
      if (!st.isFile() || st.isSymbolicLink())
        throw Error("production-release-symlink");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const raw = JSON.stringify(value) + "\n";
    if (Buffer.byteLength(raw) > 131072)
      throw Error("production-release-input-size");
    fs.writeFileSync(destination, raw);
    output[name] = crypto.createHash("sha256").update(raw).digest("hex");
  }
  return {
    enabled: policy.enabled,
    scope: policy.scope,
    rawfileSHA256: output,
  };
}
module.exports = { buildProductionReleaseInputs };
if (require.main === module)
  buildProductionReleaseInputs(path.resolve(__dirname, ".."))
    .then((value) => console.log(JSON.stringify(value, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
