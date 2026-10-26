#!/usr/bin/env python3
"""Compile real internal/Production hosts after public Session/Storage migration.

JS graphs only: no native builds, devices, signing, receipts or deployment.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

HELPER = Path(__file__).with_name("federation-delivery-graphs.py").resolve()
spec = importlib.util.spec_from_file_location("foundation_graph_helpers", HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
ROOT = helper.ROOT


def inspect_map(file):
    required = {
        "foundation-session/dist/fenced-v2.js": ROOT
        / "packages/foundation-session/dist/fenced-v2.js",
        "foundation-storage/dist/index.js": ROOT
        / "packages/foundation-storage/dist/index.js",
    }
    found = {name: [] for name in required}
    for part in helper.parts(json.loads(file.read_text())):
        sources, content = part.get("sources", []), part.get("sourcesContent", [])
        assert (
            len(sources) == len(content) and sources
        ), "Complete source content required"
        for source, body in zip(sources, content):
            normalized = source.replace("\\", "/")
            assert not any(
                old in normalized
                for old in ["foundation-session/src/", "foundation-storage/src/"]
            ), ("Private implementation remains: " + source)
            for name, expected in required.items():
                if name in normalized:
                    assert (
                        isinstance(body, str) and body.encode() == expected.read_bytes()
                    ), ("Published source bytes mismatch: " + source)
                    found[name].append(
                        {"source": source, "sha256": helper.sha(body.encode())}
                    )
    for name, records in found.items():
        assert len(records) == 1, "Expected one public implementation: " + name
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    out = args.out.resolve()
    allowed = ROOT / "artifacts/foundation-v2/boot-session-productization"
    out.relative_to(allowed)
    assert out != allowed, "Fresh child output directory required"
    node = shutil.which("node")
    assert (
        node
        and subprocess.check_output([node, "-p", "process.versions.node"], text=True)
        .strip()
        .split(".")[0]
        == "24"
    )
    out.mkdir(parents=True, exist_ok=False)
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("FOUNDATION_", "CORE_FEDERATION_"))
    }
    env.update(CI="1", RAYON_NUM_THREADS="2")
    before = helper.inputs()
    before[str(Path(__file__).resolve().relative_to(ROOT))] = helper.record(
        Path(__file__).resolve()
    )
    helper.save(out / "inputs-before.json", before)
    helper.save(
        out / "executed-sources.json",
        [
            {**helper.record(p), "utf8Source": p.read_text()}
            for p in [
                Path(__file__).resolve(),
                HELPER,
                ROOT / "tools/release-boundary/verify-js-graph.mjs",
            ]
        ],
    )
    module_before = helper.output_tree(ROOT / "artifacts/modules")
    helper.save(out / "default-module-output-before.json", module_before)
    report = {
        "status": "RUNNING",
        "scope": "Four actual Android/iOS JS host graphs: internal default entry and Production entry; no native, Hermes, device, signed module admission or Production runtime identity claims",
        "steps": [],
    }
    helper.save(out / "verification.json", report)
    try:
        for platform in ["android", "ios"]:
            for profile in ["internal", "production"]:
                target = out / (platform + "-" + profile)
                target.mkdir()
                config = (
                    "rspack.config.mjs"
                    if profile == "internal"
                    else "rspack.production.mjs"
                )
                entry = (
                    "./index.js" if profile == "internal" else "./index.production.js"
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
                    config,
                    "--entry-file",
                    entry,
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
                item = {
                    "platform": platform,
                    "profile": profile,
                    "actualEntry": helper.record(ROOT / "apps/mobile" / entry),
                    "argv": argv,
                    "startedAtEpoch": time.time(),
                }
                report["steps"].append(item)
                helper.save(out / "verification.json", report)
                with (target / "build.log").open("w") as log:
                    completed = subprocess.run(
                        argv,
                        cwd=ROOT / "apps/mobile",
                        env=env,
                        stdout=log,
                        stderr=subprocess.STDOUT,
                        timeout=300,
                    )
                item.update(exitCode=completed.returncode, finishedAtEpoch=time.time())
                helper.save(out / "verification.json", report)
                assert (
                    completed.returncode == 0
                    and (target / "index.bundle").stat().st_size > 0
                )
                item["stats"] = helper.assert_clean_stats(
                    json.loads((target / "stats.json").read_text())
                )
                item["publicImplementations"] = inspect_map(target / "index.map")
                if profile == "production":
                    with (target / "production-membership.json").open("w") as result:
                        subprocess.run(
                            [
                                node,
                                str(
                                    ROOT / "tools/release-boundary/verify-js-graph.mjs"
                                ),
                                platform,
                                str(target / "index.map"),
                                str(target / "index.bundle"),
                            ],
                            cwd=ROOT,
                            stdout=result,
                            check=True,
                        )
                item["outputs"] = [
                    helper.record(p) for p in sorted(target.rglob("*")) if p.is_file()
                ]
                helper.save(out / "verification.json", report)
                print(
                    platform + "-" + profile + " PASS public Session=1 Storage=1",
                    flush=True,
                )
        report["status"] = "PASSED_FOUR_JS_GRAPHS_NOT_NATIVE"
    except BaseException as error:
        report.update(status="FAILED", error=repr(error))
        raise
    finally:
        after = helper.inputs()
        after[str(Path(__file__).resolve().relative_to(ROOT))] = helper.record(
            Path(__file__).resolve()
        )
        helper.save(out / "inputs-after.json", after)
        drift = {
            k: {"before": before.get(k), "after": after.get(k)}
            for k in before.keys() | after.keys()
            if before.get(k) != after.get(k)
        }
        module_after = helper.output_tree(ROOT / "artifacts/modules")
        helper.save(out / "default-module-output-after.json", module_after)
        report.update(
            inputFileCount=len(before),
            inputDrift=drift,
            defaultModuleOutputChanges={
                k: {"before": module_before.get(k), "after": module_after.get(k)}
                for k in module_before.keys() | module_after.keys()
                if module_before.get(k) != module_after.get(k)
            },
            finishedAtEpoch=time.time(),
        )
        if drift:
            report["status"] = "FAILED_INPUT_DRIFT"
        helper.save(out / "verification.json", report)


if __name__ == "__main__":
    main()
