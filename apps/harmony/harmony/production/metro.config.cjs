const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
// Match release deltas' deterministic identities. Production keeps its own
// embedded entry/graph; importing the internal release entry is forbidden.
const config = require("../../metro.config.js");
const app = path.resolve(__dirname, "../..");
const graph = new Map();
process.on("exit", () => {
  const output = path.join(app, ".release-build");
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(
    path.join(output, "production.graph.json"),
    JSON.stringify(Object.fromEntries(graph), null, 2),
  );
});
module.exports = {
  ...config,
  maxWorkers: 2,
  serializer: {
    ...config.serializer,
    processModuleFilter: (module) => {
      const source = path.relative(app, module.path).split(path.sep).join("/");
      graph.set(
        source,
        crypto.createHash("sha256").update(source).digest("hex"),
      );
      return true;
    },
    createModuleIdFactory: () => (source) =>
      crypto
        .createHash("sha256")
        .update(path.relative(app, source).split(path.sep).join("/"))
        .digest("hex"),
  },
};
