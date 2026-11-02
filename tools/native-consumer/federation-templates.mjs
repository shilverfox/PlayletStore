import fs from "node:fs";

const directory = new URL("./templates/federation/", import.meta.url);

/** Run after profile-specific entry replacements. This is an App dependency,
 * never a dependency of the Node-only generator/tooling closure. */
export function applyUrlPolyfill(files) {
  const manifest = JSON.parse(files.get("package.json"));
  manifest.dependencies["react-native-url-polyfill"] = "4.0.0";
  files.set("package.json", JSON.stringify(manifest, null, 2) + "\n");
  const firstImport = 'import "react-native-url-polyfill/auto";\n';
  // A separately compiled remote must not reset the host's global URL classes.
  for (const entry of [
    "index.js",
    "index.devtools.js",
    "federation/bootstrap.js",
    "federation/host.js",
  ]) {
    if (files.has(entry)) files.set(entry, firstImport + files.get(entry));
  }
}

/** Thin consumer-owned configuration and entries; public build policy stays in its package. */
export function applyFederationFiles(files, { name, identity }) {
  const remote = name + "Remote";
  files.set(
    "federation/modules.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        applicationId: identity,
        hostName: name + "Host",
        developmentOrigin: "http://localhost:9100",
        remote: {
          name: remote,
          identity: remote + ":v1",
          entry: "./federation/remote.js",
          expose: "./Probe",
        },
      },
      null,
      2,
    ) + "\n",
  );
  for (const [source, target] of [
    ["rspack.config.mjs", "rspack.config.mjs"],
    ["host.js", "federation/host.js"],
    ["bootstrap.js", "federation/bootstrap.js"],
    ["remote.js", "federation/remote.js"],
    ["bundle-remote.mjs", "federation/bundle-remote.mjs"],
    ["README.md", "federation/README.md"],
  ]) {
    files.set(
      target,
      fs
        .readFileSync(new URL(source, directory), "utf8")
        .replaceAll("__APP_NAME__", name),
    );
  }
  files.set(
    "index.js",
    "import './federation/bootstrap';\nimport './federation/host';\n",
  );
  files.set(
    "react-native.config.cjs",
    "module.exports = { commands: require('@callstack/repack/commands') };\n",
  );
  files.delete("metro.config.cjs");
  files.set(".gitignore", files.get(".gitignore") + "dist/\n");
  if (files.has("android/app/build.gradle")) {
    const content = files.get("android/app/build.gradle");
    const anchor = "react { autolinkLibrariesWithApp() }";
    if (!content.includes(anchor))
      throw Error("Missing Android bundler configuration insertion point");
    files.set(
      "android/app/build.gradle",
      content.replace(
        anchor,
        `react {
  cliFile = file('../../node_modules/@react-native-community/cli/build/bin.js')
  bundleCommand = 'bundle'
  bundleConfig = file('../../rspack.config.mjs')
  autolinkLibrariesWithApp()
}`,
      ),
    );
  }
  if (files.has("ios/.xcode.env")) {
    files.set(
      "ios/.xcode.env",
      files.get("ios/.xcode.env") +
        `export CLI_PATH="$PROJECT_DIR/../node_modules/@react-native-community/cli/build/bin.js"
export BUNDLE_COMMAND=bundle
export BUNDLE_CONFIG=rspack.config.mjs
`,
    );
  }
  files.set(
    "README.md",
    files.get("README.md").replace("Start Metro", "Start Repack") +
      ("\nFederation profile: use npm start for the Repack host, npm run bundle:remote:android or b" +
        "undle:remote:ios and npm run serve:modules for the local example. Android development also" +
        " requires adb reverse tcp:9100 tcp:9100. Build policy and fallback are imported from the i" +
        "nstalled @foundation/federation-build package; they are not copied here. See federation/RE" +
        "ADME.md for the exact commands, public Core identity check and limitations.\n"),
  );
}
