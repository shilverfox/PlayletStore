#!/usr/bin/env python3
"""Compile test-only real MF host/remotes using the production shared policy."""
import argparse
import datetime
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
SOURCES = [
    Path(__file__),
    *[
        Path(__file__).with_name(name)
        for name in [
            "rspack.core-federation.mjs",
            "core-federation-host.js",
            "core-federation-remote.js",
        ]
    ],
    ROOT / "packages/tooling/federation-shared.mjs",
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def record(path):
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "sha256": sha(data),
        "bytes": len(data),
    }


def save(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def capture():
    paths = set(SOURCES)
    for package in (ROOT / "packages").glob("foundation-*"):
        if (package / "package.json").is_file():
            paths.add(package / "package.json")
        paths.update(p for p in (package / "dist").rglob("*") if p.is_file())
    paths.update(
        ROOT / p
        for p in [
            "package.json",
            "package-lock.json",
            "foundation.packages.json",
            "apps/mobile/package.json",
            "apps/mobile/babel.config.js",
            "apps/mobile/react-native.config.js",
        ]
    )
    return {str(p.relative_to(ROOT)): record(p) for p in sorted(paths) if p.is_file()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    assert 1024 < args.port < 65536
    out = args.out.resolve()
    out.relative_to(ROOT / "artifacts/foundation-v2/core-federation")
    out.mkdir(parents=True, exist_ok=False)
    run_id = "core-mf-" + str(time.time_ns())
    report = {
        "status": "RUNNING",
        "runId": run_id,
        "origin": "http://localhost:" + str(args.port),
        "port": args.port,
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "steps": [],
    }
    before = capture()
    save(out / "inputs-before.json", before)
    save(
        out / "executed-inputs.json",
        [{**record(p), "utf8Source": p.read_text()} for p in SOURCES],
    )
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("FOUNDATION_", "CORE_FEDERATION_"))
    }
    env.update(
        {
            "PATH": str(NODE.parent) + os.pathsep + env.get("PATH", ""),
            "NODE_OPTIONS": "--max-old-space-size=8192",
            "CI": "1",
        }
    )
    try:
        for platform in ["android", "ios"]:
            for role, variants in [
                ("remote", ["good", "incompatible"]),
                ("host", ["good", "incompatible", "no-provider"]),
            ]:
                for variant in variants:
                    target = out / role / platform / variant
                    target.mkdir(parents=True)
                    argv = [
                        str(NODE),
                        "node_modules/@react-native-community/cli/build/bin.js",
                        "bundle",
                        "--platform",
                        platform,
                        "--dev",
                        "false",
                        "--config",
                        str(SOURCES[1]),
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
                    extra = {
                        "CORE_FEDERATION_ROLE": role,
                        "CORE_FEDERATION_VARIANT": variant,
                        "CORE_FEDERATION_ORIGIN": report["origin"],
                        "CORE_FEDERATION_RUN_ID": run_id,
                        "CORE_FEDERATION_OUTPUT": str(target),
                    }
                    step = {
                        "platform": platform,
                        "role": role,
                        "variant": variant,
                        "argv": argv,
                        "environment": extra,
                        "startedAtEpoch": time.time(),
                    }
                    report["steps"].append(step)
                    save(out / "verification.json", report)
                    with (target / "build.log").open("w") as log:
                        result = subprocess.run(
                            argv,
                            cwd=ROOT / "apps/mobile",
                            env={**env, **extra},
                            stdout=log,
                            stderr=subprocess.STDOUT,
                        )
                    step.update(
                        {"exitCode": result.returncode, "finishedAtEpoch": time.time()}
                    )
                    assert result.returncode == 0, str(step)
                    step["outputs"] = [
                        record(p) for p in sorted(target.rglob("*")) if p.is_file()
                    ]
                    for p in target.rglob("*.map"):
                        sm = json.loads(p.read_text())
                        assert not any(
                            "foundation-core/src/" in s for s in sm.get("sources", [])
                        ), str(p)
                    print(platform + " " + role + " " + variant + " built", flush=True)
        report["status"] = "PASSED_TEST_JS_FEDERATION_BUILDS_NOT_OS"
    except Exception as error:
        report.update({"status": "FAILED", "error": repr(error)})
        raise
    finally:
        after = capture()
        save(out / "inputs-after.json", after)
        report["inputDrift"] = {
            k: {"before": before.get(k), "after": after.get(k)}
            for k in before.keys() | after.keys()
            if before.get(k) != after.get(k)
        }
        if report["inputDrift"]:
            report["status"] = "FAILED_INPUT_DRIFT"
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save(out / "verification.json", report)


if __name__ == "__main__":
    main()
