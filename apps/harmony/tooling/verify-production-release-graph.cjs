const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
function verifyProductionReleaseGraph(directory) {
  const read = (name) =>
    JSON.parse(fs.readFileSync(path.join(directory, name), "utf8"));
  const production = read("production.graph.json"),
    available = new Map();
  function graph(entries) {
    if (
      !entries ||
      typeof entries !== "object" ||
      Array.isArray(entries) ||
      !Object.keys(entries).length
    )
      throw Error("production-graph-empty");
    for (const [source, id] of Object.entries(entries))
      if (id !== hash(source)) throw Error("production-graph-module-id");
  }
  graph(production);
  if (
    !production["index.production.js"] ||
    production["release/base.js"] ||
    !production["release/ReleaseModuleRegistry.js"]
  )
    throw Error("production-graph-embedded-owner");
  for (const [source, id] of Object.entries(production))
    available.set(id, source);
  const modules = [];
  for (const owner of ["module-a", "module-b"]) {
    const own = read(owner + ".graph.json"),
      external = read(owner + ".external.json");
    graph(own);
    graph(external);
    if (own["release/" + owner + ".js"] !== hash("release/" + owner + ".js"))
      throw Error("production-graph-delta-entry");
    for (const [source, id] of Object.entries(external))
      if (available.get(id) !== source)
        throw Error("production-graph-missing-dependency:" + source);
    for (const [source, id] of Object.entries(own)) {
      if (available.has(id))
        throw Error("production-graph-duplicate-owner:" + source);
      if (source.includes("node_modules/") || source.includes("packages/"))
        throw Error("production-graph-remote-shared-code");
      available.set(id, source);
    }
    modules.push({
      owner,
      modules: Object.keys(own).length,
      embeddedOrPriorDependencies: Object.keys(external).length,
      graphSHA256: hash(JSON.stringify(own)),
    });
  }
  return {
    status: "PRODUCTION_BASE_AND_DELTAS_SHARE_EXACT_MODULE_IDENTITIES",
    embeddedModules: Object.keys(production).length,
    modules,
    scope:
      "Actual Metro module ownership/dependency graph; native/device execution is separately qualified.",
  };
}
module.exports = { verifyProductionReleaseGraph };
if (require.main === module)
  console.log(
    JSON.stringify(
      verifyProductionReleaseGraph(
        path.resolve(__dirname, "../.release-build"),
      ),
      null,
      2,
    ),
  );
