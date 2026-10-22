const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { spawnSync } = require("node:child_process");
const { plainDirectory } = require("./merge-module-assets.cjs");
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
function validateReleaseBuildLayout(layout) {
  if (
    !layout ||
    Object.keys(layout).sort().join(",") !== "base,modules,schemaVersion" ||
    layout.schemaVersion !== 1 ||
    layout.base !== "release/base.bundle.js" ||
    !Array.isArray(layout.modules) ||
    layout.modules.length !== 2
  )
    throw Error("Release layout mismatch");
  for (const [i, id] of ["module-a", "module-b"].entries()) {
    const m = layout.modules[i];
    if (
      !m ||
      Object.keys(m).sort().join(",") !==
        "dependsOn,entry,fontPath,imagePath,moduleId" ||
      m.moduleId !== id ||
      m.entry !== id + ".bundle.js" ||
      m.imagePath !== "resources/sample.png" ||
      m.fontPath !== "resources/font.ttf" ||
      JSON.stringify(m.dependsOn) !== JSON.stringify(i ? ["module-a"] : [])
    )
      throw Error("Release layout mismatch");
  }
  return layout;
}
function directory(dir) {
  plainDirectory(path.dirname(dir));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  plainDirectory(dir);
}
function destination(file) {
  plainDirectory(path.dirname(file));
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile())
      throw Error("Build destination must be a regular file");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
function copy(source, target) {
  const st = fs.lstatSync(source);
  if (!st.isFile() || st.isSymbolicLink())
    throw Error("Build source must be a regular file");
  destination(target);
  fs.copyFileSync(source, target);
}
function buildReleaseModules(projectRoot) {
  plainDirectory(projectRoot);
  const layout = validateReleaseBuildLayout(
    JSON.parse(
      fs.readFileSync(
        path.join(projectRoot, "release/metro-layout.json"),
        "utf8",
      ),
    ),
  );
  const build = path.join(projectRoot, ".release-build"),
    raw = path.join(projectRoot, "harmony/entry/src/main/resources/rawfile");
  directory(build);
  directory(raw);
  directory(path.join(raw, "release"));
  directory(path.join(raw, "fonts"));
  const ui = path.resolve(projectRoot, "../../packages/foundation-ui/assets");
  copy(
    path.join(ui, "StintUltraCondensed-Regular.ttf"),
    path.join(raw, "fonts/StintUltraCondensed-Regular.ttf"),
  );
  copy(
    path.join(ui, "OFL.txt"),
    path.join(raw, "fonts/StintUltraCondensed-OFL.txt"),
  );
  const owners = ["base", ...layout.modules.map((m) => m.moduleId)],
    seen = new Set(),
    graphs = {};
  for (const owner of owners) {
    const staging = path.join(build, owner + "-assets");
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging);
    const bundle = path.join(raw, "release", owner + ".bundle.js");
    destination(bundle);
    const result = spawnSync(
      path.join(projectRoot, "node_modules/.bin/react-native"),
      [
        "bundle-harmony",
        "--entry-file",
        "release/" + owner + ".js",
        "--dev",
        "false",
        "--config",
        "metro.release.config.js",
        "--bundle-output",
        bundle,
        "--assets-dest",
        staging,
      ],
      {
        cwd: projectRoot,
        env: { ...process.env, FOUNDATION_HARMONY_RELEASE_BUNDLE: owner },
        stdio: "inherit",
      },
    );
    if (result.error || result.status !== 0)
      throw Error("Release bundle failed " + owner);
    const graph = JSON.parse(
      fs.readFileSync(path.join(build, owner + ".graph.json"), "utf8"),
    );
    graphs[owner] = graph;
    for (const key of Object.keys(graph)) {
      if (seen.has(key)) throw Error("Repeated serialized source " + key);
      seen.add(key);
    }
    if (!Object.hasOwn(graph, "release/" + owner + ".js"))
      throw Error("Missing owner entry");
    if (
      owner !== "base" &&
      Object.keys(graph).some(
        (key) =>
          key.includes("node_modules/") ||
          key.includes("packages/") ||
          key === "release/base.js",
      )
    )
      throw Error("Remote includes trusted/shared runtime");
  }
  const artifacts = [];
  for (const module of layout.modules) {
    if (!fs.existsSync(path.join(build, "artifacts")))
      fs.mkdirSync(path.join(build, "artifacts"));
    plainDirectory(path.join(build, "artifacts"));
    const directory = path.join(build, "artifacts", module.moduleId);
    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(path.join(directory, "resources"), { recursive: true });
    copy(
      path.join(raw, "release", module.moduleId + ".bundle.js"),
      path.join(directory, module.entry),
    );
    copy(
      path.join(projectRoot, "modules/assets/foundation-sample.png"),
      path.join(directory, module.imagePath),
    );
    copy(
      path.join(raw, "fonts/StintUltraCondensed-Regular.ttf"),
      path.join(directory, module.fontPath),
    );
    const files = [module.entry, module.imagePath, module.fontPath].map(
      (relative) => {
        const bytes = fs.readFileSync(path.join(directory, relative));
        return { path: relative, size: bytes.length, sha256: sha(bytes) };
      },
    );
    artifacts.push({
      moduleId: module.moduleId,
      dependsOn: module.dependsOn,
      files,
    });
  }
  copy(
    path.join(projectRoot, "release/metro-layout.json"),
    path.join(raw, "harmony-release-layout.json"),
  );
  const result = {
    schemaVersion: 1,
    devicePassed: false,
    graphs: Object.fromEntries(
      Object.entries(graphs).map(([owner, graph]) => [
        owner,
        {
          moduleCount: Object.keys(graph).length,
          sha256: sha(JSON.stringify(graph)),
          entryId: graph["release/" + owner + ".js"],
        },
      ]),
    ),
    artifacts,
  };
  destination(path.join(build, "layout-evidence.json"));
  fs.writeFileSync(
    path.join(build, "layout-evidence.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  return result;
}
module.exports = { buildReleaseModules, validateReleaseBuildLayout };
if (require.main === module) buildReleaseModules(path.resolve(__dirname, ".."));
