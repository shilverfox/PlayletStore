/** Explicit, immutable qualification run selection. Never changes compiled policy. */
import fs from "node:fs";
import path from "node:path";
import { canonicalJson } from "@foundation/module-contracts";

function plain(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid() ||
    (directory
      ? !stat.isDirectory() || (stat.mode & 0o777) !== 0o700
      : !stat.isFile() || stat.nlink !== 1 || stat.size > 1048576)
  )
    throw Error("Owned qualification run input required");
  return stat;
}
export function runDirectory(directory, runId, create = false) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(runId ?? ""))
    throw Error("Explicit safe run identifier required");
  let current = directory;
  for (const part of ["runs", runId]) {
    current = path.join(current, part);
    if (create && !fs.existsSync(current))
      fs.mkdirSync(current, { mode: 0o700 });
    plain(current, true);
  }
  return current;
}
export function immutableRunOutput(file, bytes) {
  bytes = Buffer.from(bytes);
  if (fs.existsSync(file)) {
    const stat = plain(file);
    if ((stat.mode & 0o777) !== 0o600 || !fs.readFileSync(file).equals(bytes))
      throw Error(
        "Run output already differs; never replace an unknown session or fixture",
      );
  } else fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
}
function checkedEntry(directory, value, platform, runId, moduleIds, snapshots) {
  const compiled = JSON.parse(
    fs.readFileSync(path.join(directory, "policy/configFixture.json"), "utf8"),
  );
  if (compiled.enabled !== true)
    throw Error(
      "Compiled configuration gate disabled; prepare a new reviewed binary",
    );
  const primary = snapshots.get(moduleIds[0]);
  if (
    !primary ||
    value.formatVersion !== 1 ||
    value.platform !== platform ||
    value.runId !== runId ||
    value.appId !== primary.binding.appId ||
    value.runtimeId !== primary.descriptor.runtimeId ||
    value.controlPlane !== "signed-config" ||
    value.timingOnly !== false ||
    (value.debugFlowObserver !== undefined &&
      value.debugFlowObserver !== true) ||
    canonicalJson(value.moduleIds) !== canonicalJson(moduleIds) ||
    canonicalJson(value.artifactIds) !==
      canonicalJson(
        Object.fromEntries(
          moduleIds.map((id) => [id, snapshots.get(id).manifest.artifactId]),
        ),
      )
  )
    throw Error("Qualification run differs from actual signed modules/binary");
  return value;
}
export function prepareRuntimeRun(
  directory,
  platform,
  runId,
  moduleIds,
  snapshots,
  options = {},
) {
  if (
    Object.keys(options).some((key) => key !== "debugFlowObserver") ||
    (options.debugFlowObserver !== undefined &&
      options.debugFlowObserver !== true)
  )
    throw Error(
      "Only the explicit private debugFlowObserver:true option is supported",
    );
  const first = snapshots.get(moduleIds[0]);
  const value = checkedEntry(
    directory,
    {
      formatVersion: 1,
      purpose:
        "Explicit loopback signed-config and independent debug module run; no timing evidence replacement",
      appId: first.binding.appId,
      platform,
      runId,
      runtimeId: first.descriptor.runtimeId,
      timingOnly: false,
      controlPlane: "signed-config",
      ...(options.debugFlowObserver === true
        ? { debugFlowObserver: true }
        : {}),
      moduleIds,
      artifactIds: Object.fromEntries(
        moduleIds.map((id) => [id, snapshots.get(id).manifest.artifactId]),
      ),
    },
    platform,
    runId,
    moduleIds,
    snapshots,
  );
  const output = runDirectory(directory, runId, true);
  immutableRunOutput(
    path.join(output, "entry.json"),
    JSON.stringify(value, null, 2) + "\n",
  );
  return {
    directory: output,
    fixture: path.relative(directory, path.join(output, "entry.json")),
    value,
  };
}
export function loadRuntimeRun(
  directory,
  platform,
  runId,
  moduleIds,
  snapshots,
) {
  const output = runDirectory(directory, runId);
  const file = path.join(output, "entry.json");
  plain(file);
  const value = checkedEntry(
    directory,
    JSON.parse(fs.readFileSync(file, "utf8")),
    platform,
    runId,
    moduleIds,
    snapshots,
  );
  return { directory: output, value };
}
export function readEntryFixture(directory, relative = "qualification.json") {
  const match = /^runs\/([a-z][a-z0-9-]{0,63})\/entry\.json$/.exec(relative);
  if (relative !== "qualification.json" && !match)
    throw Error(
      "Explicit qualification.json or immutable named run entry required",
    );
  if (match) runDirectory(directory, match[1]);
  const file = path.join(directory, relative);
  plain(file);
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (match) {
    const compiled = JSON.parse(
      fs.readFileSync(
        path.join(directory, "policy/configFixture.json"),
        "utf8",
      ),
    );
    const descriptor = JSON.parse(
      fs.readFileSync(
        path.join(directory, "native-runtime-compatibility-final.json"),
        "utf8",
      ),
    );
    if (
      compiled.enabled !== true ||
      value.controlPlane !== "signed-config" ||
      (value.debugFlowObserver !== undefined &&
        value.debugFlowObserver !== true) ||
      value.runId !== match[1] ||
      value.timingOnly !== false ||
      value.runtimeId !== descriptor.runtimeId
    )
      throw Error(
        "Named entry requires the actual enabled compiled configuration and runtime",
      );
  }
  return value;
}
