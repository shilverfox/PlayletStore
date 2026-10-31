/** Release graph is independent of debug graph. Each preceding owner owns its
 * serialized IDs exactly once, including A when B imports A. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { mergeConfig } = require("@react-native/metro-config");
const base = require("./metro.config");
const owner = process.env.FOUNDATION_HARMONY_RELEASE_BUNDLE,
  order = ["base", "module-a", "module-b"];
if (!order.includes(owner)) throw Error("Release owner required");
const output = path.join(__dirname, ".release-build");
fs.mkdirSync(output, { recursive: true });
const prior = new Map();
for (const name of order.slice(0, order.indexOf(owner))) {
  const graph = JSON.parse(
    fs.readFileSync(path.join(output, name + ".graph.json"), "utf8"),
  );
  for (const [key, id] of Object.entries(graph)) {
    if (prior.has(key)) throw Error("Duplicate preceding graph owner");
    prior.set(key, id);
  }
}
const external = new Map();
const graph = new Map(),
  ids = new Map();
const relative = (value) =>
  path.relative(__dirname, value).split(path.sep).join("/");
const idFor = (value) => {
  const key = relative(value),
    id = crypto.createHash("sha256").update(key).digest("hex");
  if (ids.has(id) && ids.get(id) !== key)
    throw Error("Release Metro ID collision");
  ids.set(id, key);
  return id;
};
process.on("exit", () => {
  const target = path.join(output, owner + ".graph.json");
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile())
      throw Error("Unsafe graph destination");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  fs.writeFileSync(target, JSON.stringify(Object.fromEntries(graph), null, 2));
  fs.writeFileSync(
    path.join(output, owner + ".external.json"),
    JSON.stringify(Object.fromEntries(external), null, 2),
  );
});
module.exports = mergeConfig(base, {
  serializer: {
    createModuleIdFactory: () => idFor,
    processModuleFilter: (module) => {
      const key = relative(module.path);
      if (owner !== "base" && prior.has(key)) external.set(key, prior.get(key));
      if (
        owner !== "base" &&
        (prior.has(key) ||
          key.includes("__prelude__") ||
          key.includes("metro-runtime/src/polyfills/"))
      )
        return false;
      graph.set(key, idFor(module.path));
      return true;
    },
  },
});
