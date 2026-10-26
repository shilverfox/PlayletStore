#!/usr/bin/env python3
"""Build six real mobile Re.Pack JS graphs through the current private host adapter.

Requires Node 24 on PATH plus apps/mobile's installed build peers. Does not build
native hosts, generate receipts/manifests, touch devices, or delete module output.
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
EXCLUDED = {
    "node_modules",
    "build",
    "Pods",
    ".cxx",
    ".gradle",
    ".git",
    "__pycache__",
    "artifacts",
    "tests",
    "__tests__",
    "test-tools",
}
SOURCE_SUFFIXES = {
    ".js",
    ".mjs",
    ".cjs",
    ".jsx",
    ".ts",
    ".tsx",
    ".json",
    ".json5",
    ".lock",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def record(path):
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "bytes": len(data),
        "sha256": sha(data),
    }


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def tree(directory, suffixes=None):
    result = []
    if not directory.is_dir():
        return result
    for current, dirs, files in os.walk(directory):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDED and not d.startswith("."))
        for name in sorted(files):
            path = Path(current) / name
            if (
                path.is_file()
                and not path.is_symlink()
                and (suffixes is None or path.suffix in suffixes)
            ):
                result.append(path)
    return result


def inputs():
    files = {Path(__file__).resolve()}
    for directory in ["apps/mobile/src", "modules", "packages"]:
        files.update(tree(ROOT / directory, SOURCE_SUFFIXES))
    files.update(
        p
        for p in (ROOT / "apps/mobile").iterdir()
        if p.is_file() and p.suffix in SOURCE_SUFFIXES
    )
    for name in ["package.json", "package-lock.json", "foundation.packages.json"]:
        files.add(ROOT / name)
    # Source metadata includes the actual compiled package entries and Re.Pack CLI code.
    files.update(
        tree(
            ROOT / "apps/mobile/node_modules/@callstack/repack/dist/commands",
            {".js", ".json"},
        )
    )
    for name in [
        "@callstack/repack",
        "@rspack/core",
        "@module-federation/enhanced",
        "@module-federation/rspack",
        "@babel/core",
        "@react-native-community/cli",
        "@swc/helpers",
        "react-native",
        "react",
    ]:
        files.add(ROOT / "apps/mobile/node_modules" / name / "package.json")
    return {str(p.relative_to(ROOT)): record(p) for p in sorted(files)}


def output_tree(directory):
    return (
        {
            str(p.relative_to(ROOT)): record(p)
            for p in sorted(directory.rglob("*"))
            if p.is_file() and not p.is_symlink()
        }
        if directory.is_dir()
        else {}
    )


def parts(value):
    if "sections" in value:
        for section in value["sections"]:
            yield from parts(section["map"])
    else:
        yield value


def assert_clean_stats(value):
    assert isinstance(value, dict), "Compiler stats must be an object"
    assert isinstance(
        value.get("errors"), list
    ), "Compiler stats must report errors explicitly"
    assert (
        type(value.get("errorsCount")) is int
        and value["errorsCount"] == 0
        and not value["errors"]
    ), "Compiler reported errors despite CLI exit status"
    for child in value.get("children", []):
        assert_clean_stats(child)
    return {"errors": [], "errorsCount": 0, "warningsCount": value.get("warningsCount")}


def inspect_map(path, remote, entry):
    core, fallback, entry_matches = [], [], []
    core_bytes = (ROOT / "packages/foundation-core/dist/index.js").read_bytes()
    fallback_bytes = (
        ROOT / "packages/foundation-federation-build/runtime-plugin.cjs"
    ).read_bytes()
    for part in parts(json.loads(path.read_text())):
        for source, content in zip(
            part.get("sources", []), part.get("sourcesContent", [])
        ):
            normalized = source.replace("\\", "/")
            assert "foundation-core/src/" not in normalized, (
                "Legacy Core source serialized: " + source
            )
            assert (
                "apps/mobile/runtime/module-fallback.js" not in normalized
            ), "Legacy fallback adapter serialized"
            if content is not None and content.encode() == entry.read_bytes():
                entry_matches.append(source)
            if "foundation-core/dist/" in normalized:
                assert (
                    content is not None and content.encode() == core_bytes
                ), "Core sourcesContent mismatch"
                core.append({"source": source, "sha256": sha(content.encode())})
            if "foundation-federation-build/runtime-plugin.cjs" in normalized:
                assert (
                    content is not None and content.encode() == fallback_bytes
                ), "Public fallback sourcesContent mismatch"
                fallback.append({"source": source, "sha256": sha(content.encode())})
    assert len(core) == (0 if remote else 1), "Core source count must be host1/remote0"
    assert len(fallback) == (
        0 if remote else 1
    ), "Public runtime fallback count must be host1/remote0"
    assert entry_matches, "Actual entry sourcesContent missing"
    return {
        "map": record(path),
        "coreCount": len(core),
        "core": core,
        "publicFallbackCount": len(fallback),
        "publicFallback": fallback,
        "actualEntrySourceMatches": entry_matches,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    node = shutil.which("node")
    if node is None:
        raise RuntimeError("Node24 must be available on PATH")
    version = subprocess.check_output(
        [node, "-p", "process.versions.node"], text=True
    ).strip()
    if version.split(".")[0] != "24":
        raise RuntimeError("Node24 required on PATH; found " + version)
    out = args.out.resolve()
    allowed = ROOT / "artifacts/foundation-v2/federation-delivery"
    out.relative_to(allowed)
    if out == allowed:
        raise RuntimeError("A new child evidence directory is required")
    out.mkdir(parents=True, exist_ok=False)
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("FOUNDATION_", "CORE_FEDERATION_"))
    }
    env.update({"CI": "1", "NODE_OPTIONS": "--max-old-space-size=8192"})
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "node": {"resolvedFromPATH": node, "version": version},
        "steps": [],
        "scope": "JS-only actual private mobile rspack adapter plus public federation-build; no Production/Harmony/native/device/receipt publication",
    }
    report["installedSwcHelpers"] = record(
        ROOT / "apps/mobile/node_modules/@swc/helpers/package.json"
    )
    report["installedSwcHelpers"]["version"] = json.loads(
        (ROOT / "apps/mobile/node_modules/@swc/helpers/package.json").read_text()
    )["version"]
    before = inputs()
    save(out / "inputs-before.json", before)
    module_before = output_tree(ROOT / "artifacts/modules")
    save(out / "default-module-output-before.json", module_before)
    tool = Path(__file__).resolve()
    save(out / "executed-input.json", {**record(tool), "utf8Source": tool.read_text()})
    public = ROOT / "packages/foundation-federation-build"
    save(
        out / "public-build-source-inputs.json",
        [
            {**record(public / p), "utf8Source": (public / p).read_text()}
            for p in [
                "package.json",
                "index.mjs",
                "shared.mjs",
                "config.mjs",
                "runtime-plugin.cjs",
            ]
        ],
    )
    save(out / "execution.json", report)
    child = None
    try:
        definitions = {}
        for path in (ROOT / "modules").glob("*/foundation-module.json"):
            definition = json.loads(path.read_text())
            if definition["moduleId"] in ["demo_a", "demo_b"]:
                definitions[definition["moduleId"]] = path.parent / definition["entry"]
        assert set(definitions) == {"demo_a", "demo_b"}
        for platform in ["android", "ios"]:
            for name in ["host", "demo_a", "demo_b"]:
                remote = name != "host"
                target = out / (platform + "-" + name)
                target.mkdir()
                entry = definitions[name] if remote else ROOT / "apps/mobile/index.js"
                extra = (
                    {"FOUNDATION_MODULE": name}
                    if remote
                    else {"FOUNDATION_HOST_ENTRY": "./index.js"}
                )
                argv = [
                    node,
                    "node_modules/@react-native-community/cli/build/bin.js",
                    "bundle",
                    "--platform",
                    platform,
                    "--dev",
                    "false",
                    "--config",
                    "rspack.config.mjs",
                    "--entry-file",
                    str(entry),
                    "--bundle-output",
                    str(target / "index.bundle"),
                    "--sourcemap-output",
                    str(target / "index.map"),
                    "--assets-dest",
                    str(target / "assets"),
                    "--json",
                    str(target / "stats.json"),
                    "--max-workers",
                    "2",
                ]
                step = {
                    "platform": platform,
                    "name": name,
                    "actualEntry": record(entry),
                    "cwd": "apps/mobile",
                    "argv": argv,
                    "environment": extra,
                    "startedAtEpoch": time.time(),
                }
                report["steps"].append(step)
                with (target / "build.log").open("w") as log:
                    child = subprocess.Popen(
                        argv,
                        cwd=ROOT / "apps/mobile",
                        env={**env, **extra},
                        stdout=log,
                        stderr=subprocess.STDOUT,
                    )
                    step["pid"] = child.pid
                    save(out / "execution.json", report)
                    print(
                        platform + "-" + name + " running pid=" + str(child.pid),
                        flush=True,
                    )
                    code = child.wait()
                    child = None
                step.update(exitCode=code, finishedAtEpoch=time.time())
                save(out / "execution.json", report)
                assert code == 0, (
                    platform + "-" + name + " bundle failed; inspect build.log"
                )
                assert (target / "index.bundle").stat().st_size > 0 and (
                    target / "stats.json"
                ).stat().st_size > 0
                step["compilerStats"] = assert_clean_stats(
                    json.loads((target / "stats.json").read_text())
                )
                step["graph"] = inspect_map(target / "index.map", remote, entry)
                step["outputs"] = [
                    record(p) for p in sorted(target.rglob("*")) if p.is_file()
                ]
                save(out / "execution.json", report)
                print(
                    platform
                    + "-"
                    + name
                    + " PASS Core="
                    + str(step["graph"]["coreCount"])
                    + " publicFallback="
                    + str(step["graph"]["publicFallbackCount"]),
                    flush=True,
                )
        report["status"] = "PASS_SIX_REAL_MAIN_JS_GRAPHS"
    except BaseException as error:
        report.update(status="FAILED", error=repr(error))
        raise
    finally:
        if child is not None and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=30)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        after = inputs()
        save(out / "inputs-after.json", after)
        module_after = output_tree(ROOT / "artifacts/modules")
        save(out / "default-module-output-after.json", module_after)
        drift = {
            k: {"before": before.get(k), "after": after.get(k)}
            for k in before.keys() | after.keys()
            if before.get(k) != after.get(k)
        }
        default_output_changes = {
            k: {"before": module_before.get(k), "after": module_after.get(k)}
            for k in module_before.keys() | module_after.keys()
            if module_before.get(k) != module_after.get(k)
        }
        report.update(
            finishedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            inputFileCount=len(before),
            inputDrift=drift,
            defaultModuleOutputChanges=default_output_changes,
            defaultModuleOutputPolicy="Observed only, never removed or restored; no user content cleanup",
            noNativeDeviceOrProductionBuild=True,
        )
        if drift:
            report["status"] = "FAILED_INPUT_DRIFT"
        save(out / "execution.json", report)


if __name__ == "__main__":
    main()
