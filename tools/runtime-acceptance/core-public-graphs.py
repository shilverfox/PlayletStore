#!/usr/bin/env python3
"""Build real JS-only Core graphs without changing rawfiles or signed artifacts."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time


ROOT = Path(__file__).resolve().parents[2]
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
EXCLUDED = {
    "node_modules",
    "build",
    "Pods",
    ".cxx",
    ".hvigor",
    ".gradle",
    "vendor",
    "research",
    "__pycache__",
    ".module-build",
    ".release-build",
    "artifacts",
}
SUFFIXES = {
    ".js",
    ".mjs",
    ".cjs",
    ".jsx",
    ".ts",
    ".tsx",
    ".json",
    ".json5",
    ".sh",
    ".py",
    ".lock",
    ".yml",
    ".yaml",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def record(path):
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "bytes": len(data),
        "sha256": digest(data),
    }


def inputs():
    files = set()
    for start in [
        ROOT / "apps/mobile",
        ROOT / "apps/harmony",
        ROOT / "packages",
        ROOT / "modules",
    ]:
        for current, dirs, names in os.walk(start):
            dirs[:] = [d for d in dirs if d not in EXCLUDED and not d.startswith(".")]
            for name in names:
                path = Path(current) / name
                if path.suffix in SUFFIXES and path.is_file() and not path.is_symlink():
                    files.add(path)
    for name in [
        "package.json",
        "package-lock.json",
        "foundation.packages.json",
        "module-definitions.json",
    ]:
        if (ROOT / name).is_file():
            files.add(ROOT / name)
    files.add(Path(__file__).resolve())
    # Capture actual CLI implementations independently of authored workspace files.
    for start in [
        "apps/mobile/node_modules/@callstack/repack/dist/commands",
        "apps/harmony/node_modules/@react-native-oh/react-native-harmony-cli/dist/commands",
    ]:
        folder = ROOT / start
        if folder.is_dir():
            files.update(
                p
                for p in folder.rglob("*")
                if p.is_file() and p.suffix in {".js", ".json"}
            )
    return {str(p.relative_to(ROOT)): record(p) for p in sorted(files)}


def flattened_maps(value):
    if "sections" in value:
        for section in value["sections"]:
            yield from flattened_maps(section["map"])
    else:
        yield value


def inspect_map(path):
    matches = []
    public = {}
    total = 0
    for part in flattened_maps(json.loads(path.read_text())):
        for name, content in zip(
            part.get("sources", []), part.get("sourcesContent", [])
        ):
            total += 1
            normalized = name.replace("\\", "/")
            if "packages/foundation-" in normalized:
                package_path = normalized[normalized.index("packages/foundation-") :]
                if content is not None:
                    public[package_path] = digest(content.encode())
            if (
                "foundation-core/src/" in normalized
                or "foundation-core/dist/" in normalized
            ):
                assert (
                    content is not None
                ), "Core map must include actual source content"
                candidate = (
                    "packages/" + normalized.split("packages/", 1)[1]
                    if "packages/" in normalized
                    else None
                )
                expected = ROOT / candidate if candidate else None
                matches.append(
                    {
                        "source": name,
                        "sha256": digest(content.encode()),
                        "bytes": len(content.encode()),
                        "currentPhysicalSource": candidate,
                        "equalsCurrentPhysicalSource": expected is not None
                        and expected.is_file()
                        and expected.read_bytes() == content.encode(),
                    }
                )
    assert all(
        "foundation-core/src/" not in row["source"] for row in matches
    ), "Legacy Core source is still serialized"
    assert len(matches) <= 1, "More than one Core implementation serialized"
    assert all(
        row["equalsCurrentPhysicalSource"] for row in matches
    ), "Core sourcesContent differs from physical public dist"
    return {
        "map": record(path),
        "sourceCount": total,
        "core": matches,
        "coreCount": len(matches),
        "publicPackageSources": public,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    out = Path(args.out).resolve()
    out.relative_to(ROOT / "artifacts/foundation-v2/core-public-graph")
    out.mkdir(parents=True, exist_ok=False)
    source = Path(__file__).read_bytes()
    write(
        out / "executed-input.json",
        {
            "path": str(Path(__file__).relative_to(ROOT)),
            "sha256": digest(source),
            "bytes": len(source),
            "utf8Source": source.decode(),
        },
    )
    env = dict(os.environ)
    cleared = {}
    for key in list(env):
        if key.startswith("FOUNDATION_") or key in {
            "RNOH_BUNDLE_DEBUG",
            "HERMES_V1_ENABLED",
        }:
            cleared[key] = env.pop(key)
    env["PATH"] = str(NODE.parent) + os.pathsep + env.get("PATH", "")
    env["CI"] = "1"
    env["NODE_OPTIONS"] = "--max-old-space-size=8192"
    caches = []
    for folder, names in [
        (".module-build", ["base.json", "a.json", "b.json"]),
        (
            ".release-build",
            ["base.graph.json", "module-a.graph.json", "module-b.graph.json"],
        ),
    ]:
        for name in names:
            path = ROOT / "apps/harmony" / folder / name
            exists = path.exists()
            if exists:
                assert path.is_file() and not path.is_symlink()
            data = path.read_bytes() if exists else None
            caches.append(
                {
                    "path": str(path.relative_to(ROOT)),
                    "present": exists,
                    "sha256": digest(data) if exists else None,
                    "base64": base64.b64encode(data).decode() if exists else None,
                }
            )
    write(out / "owner-cache-before.json", caches)
    before = inputs()
    write(out / "inputs-before.json", before)
    execution = {
        "status": "RUNNING",
        "startedAtEpoch": time.time(),
        "executedTool": record(Path(__file__).resolve()),
        "clearedEnvironmentNames": sorted(cleared),
        "steps": [],
        "limits": [
            "JS-only bundler graph evidence, no native build or OS execution",
            "No Core-consuming MF remote executed; no cross-remote constructor singleton claim",
            "Zero Core in a release owner graph is permitted and does not establish sharing",
        ],
    }
    write(out / "execution.json", execution)

    def run(label, cwd, argv, extra_env=None, owner=None):
        target = out / label
        target.mkdir(parents=True)
        step = {
            "label": label,
            "cwd": str(cwd.relative_to(ROOT)),
            "argv": list(map(str, argv)),
            "extraEnvironment": extra_env or {},
            "startedAtEpoch": time.time(),
        }
        execution["steps"].append(step)
        write(out / "execution.json", execution)
        with (target / "build.log").open("w") as log:
            result = subprocess.run(
                list(map(str, argv)),
                cwd=cwd,
                env={**env, **(extra_env or {})},
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        step.update({"exitCode": result.returncode, "finishedAtEpoch": time.time()})
        write(out / "execution.json", execution)
        assert result.returncode == 0, label + " bundle command failed"
        assert (target / "index.bundle").stat().st_size > 0
        step["bundle"] = record(target / "index.bundle")
        step["graph"] = inspect_map(target / "index.map")
        if owner:
            cache = ROOT / "apps/harmony" / owner
            graph = json.loads(cache.read_text())
            write(target / "owner-graph.json", graph)
            step["ownerGraph"] = record(target / "owner-graph.json")
            step["coreOwned"] = {
                key: value for key, value in graph.items() if "foundation-core/" in key
            }
            assert not any("foundation-core/src/" in key for key in graph)
            assert len(step["coreOwned"]) <= 1
        write(out / "execution.json", execution)
        print(label + " PASSED Core=" + str(step["graph"]["coreCount"]), flush=True)

    try:
        mobile = ROOT / "apps/mobile"
        for profile in ["main", "production"]:
            for platform in ["android", "ios"]:
                label = "mobile-" + platform + "-" + profile
                target = out / label
                run(
                    label,
                    mobile,
                    [
                        NODE,
                        "node_modules/@react-native-community/cli/build/bin.js",
                        "bundle",
                        "--platform",
                        platform,
                        "--entry-file",
                        "index.js" if profile == "main" else "index.production.js",
                        "--dev",
                        "false",
                        "--config",
                        (
                            "rspack.config.mjs"
                            if profile == "main"
                            else "rspack.production.mjs"
                        ),
                        "--bundle-output",
                        target / "index.bundle",
                        "--sourcemap-output",
                        target / "index.map",
                        "--assets-dest",
                        target / "assets",
                        "--json",
                        target / "stats.json",
                        "--max-workers",
                        "2",
                    ],
                )
        harmony = ROOT / "apps/harmony"
        for profile, names in [
            ("internal", ["base", "a", "b"]),
            ("release", ["base", "module-a", "module-b"]),
        ]:
            for name in names:
                label = "harmony-" + profile + "-" + name
                target = out / label
                run(
                    label,
                    harmony,
                    [
                        NODE,
                        "node_modules/react-native/cli.js",
                        "bundle-harmony",
                        "--entry-file",
                        ("modules/" if profile == "internal" else "release/")
                        + name
                        + ".js",
                        "--dev",
                        "false",
                        "--config",
                        (
                            "metro.modules.config.js"
                            if profile == "internal"
                            else "metro.release.config.js"
                        ),
                        "--bundle-output",
                        target / "index.bundle",
                        "--sourcemap-output",
                        target / "index.map",
                        "--assets-dest",
                        target / "assets",
                    ],
                    {
                        (
                            "FOUNDATION_HARMONY_BUNDLE"
                            if profile == "internal"
                            else "FOUNDATION_HARMONY_RELEASE_BUNDLE"
                        ): name
                    },
                    (
                        (".module-build/" + name + ".json")
                        if profile == "internal"
                        else (".release-build/" + name + ".graph.json")
                    ),
                )
        execution["status"] = "PASSED"
    except Exception as error:
        execution.update({"status": "FAILED", "error": str(error)})
        raise
    finally:
        restored = []
        for row in caches:
            path = ROOT / row["path"]
            if row["present"]:
                path.write_bytes(base64.b64decode(row["base64"]))
                restored.append(
                    {
                        "path": row["path"],
                        "restored": digest(path.read_bytes()) == row["sha256"],
                    }
                )
            else:
                path.unlink(missing_ok=True)
                restored.append({"path": row["path"], "restored": not path.exists()})
        write(out / "owner-cache-restored.json", restored)
        after = inputs()
        write(out / "inputs-after.json", after)
        drift = {
            key: {"before": before.get(key), "after": after.get(key)}
            for key in before.keys() | after.keys()
            if before.get(key) != after.get(key)
        }
        execution.update(
            {
                "finishedAtEpoch": time.time(),
                "inputFileCount": len(before),
                "inputDrift": drift,
                "ownerCacheRestored": all(r["restored"] for r in restored),
            }
        )
        if drift or not execution["ownerCacheRestored"]:
            execution["status"] = "FAILED_INPUT_DRIFT_OR_CACHE_RESTORE"
        write(out / "execution.json", execution)


if __name__ == "__main__":
    main()
