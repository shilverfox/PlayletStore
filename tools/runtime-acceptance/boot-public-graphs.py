#!/usr/bin/env python3
"""Compile six actual public Boot JS host graphs; no native/OS/receipt mutation."""
import argparse
import base64
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import time

HELPER = Path(__file__).with_name("federation-delivery-graphs.py").resolve()
spec = importlib.util.spec_from_file_location("foundation_boot_graph_helpers", HELPER)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
ROOT = helper.ROOT
TOOL = Path(__file__).resolve()
EXPECTED = {
    "@foundation/boot": ("foundation-boot", ["dist/index.js"]),
    "@foundation/release-contracts": (
        "foundation-release-contracts",
        ["dist/index.js", "dist/validation.js"],
    ),
    "@foundation/session": ("foundation-session", ["dist/fenced-v2.js"]),
    "@foundation/scoped-storage": ("foundation-storage", ["dist/index.js"]),
}


def archive_members(ledger):
    receipts = json.loads(ledger.read_text())
    result, products = {}, []
    for name, (directory, members) in EXPECTED.items():
        matches = [r for r in receipts if r["name"] == name]
        assert len(matches) == 1, "Exactly one frozen archive required: " + name
        receipt = matches[0]
        file = Path(receipt["path"])
        assert file.is_absolute() and file.is_file() and not file.is_symlink()
        data = file.read_bytes()
        integrity = (
            "sha512-"
            + base64.b64encode(__import__("hashlib").sha512(data).digest()).decode()
        )
        assert len(data) == receipt["bytes"] and integrity == receipt["integrity"], (
            "Frozen archive differs: " + name
        )
        records = []
        with tarfile.open(file, "r:gz") as archive:
            for member in members:
                entry = archive.getmember("package/" + member)
                assert entry.isfile(), "Archive member must be regular"
                content = archive.extractfile(entry).read()
                source = ROOT / "packages" / directory / member
                assert (
                    source.read_bytes() == content
                ), "Current dist differs from frozen archive: " + str(source)
                key = directory + "/" + member
                result[key] = content
                records.append(
                    {
                        "member": member,
                        "bytes": len(content),
                        "sha256": helper.sha(content),
                        "current": helper.record(source),
                    }
                )
        products.append(
            {
                "name": name,
                "version": receipt["version"],
                "path": str(file),
                "bytes": len(data),
                "sha256": helper.sha(data),
                "integrity": integrity,
                "members": records,
            }
        )
    return result, products


def inputs():
    result = helper.inputs()
    files = {TOOL, HELPER, ROOT / "tools/release-boundary/verify-js-graph.mjs"}
    files.update(
        helper.tree(ROOT / "apps/harmony", helper.SOURCE_SUFFIXES | {".sh", ".py"})
    )
    for folder, names in [
        (
            "apps/harmony/node_modules",
            [
                "react-native",
                "react",
                "@react-native-oh/react-native-harmony",
                "@react-native-oh/react-native-harmony-cli",
                "@react-native/metro-config",
                "@react-native-community/cli",
                "@babel/core",
                "metro",
                "metro-transform-worker",
            ],
        ),
        ("node_modules", ["typescript"]),
    ]:
        for name in names:
            package = ROOT / folder / name / "package.json"
            if package.is_file():
                files.add(package)
    for folder in [
        "apps/harmony/node_modules/@react-native-oh/react-native-harmony-cli/dist/commands",
        "apps/harmony/node_modules/@react-native-oh/react-native-harmony",
    ]:
        files.update(helper.tree(ROOT / folder, {".js", ".json"}))
    for file in files:
        result[str(file.relative_to(ROOT))] = helper.record(file)
    return dict(sorted(result.items()))


def compiler_stats(value):
    result = helper.assert_clean_stats(value)
    assert isinstance(
        value.get("warnings"), list
    ), "Compiler warnings field must be explicit"
    assert (
        type(value.get("warningsCount")) is int and value["warningsCount"] >= 0
    ), "Compiler warning count must be explicit"
    result.update(warnings=value["warnings"], warningsCount=value["warningsCount"])
    result["children"] = [compiler_stats(child) for child in value.get("children", [])]
    return result


def inspect_map(file, frozen, mobile, entry):
    required = {
        k: v
        for k, v in frozen.items()
        if mobile or k.startswith(("foundation-boot/", "foundation-release-contracts/"))
    }
    found = {name: [] for name in required}
    legacy_forwarders, entry_matches, total = [], [], 0
    for part in helper.parts(json.loads(file.read_text())):
        sources, bodies = part.get("sources"), part.get("sourcesContent")
        assert (
            isinstance(sources, list)
            and sources
            and isinstance(bodies, list)
            and len(sources) == len(bodies)
        ), "Complete source map required"
        for name, body in zip(sources, bodies):
            total += 1
            normalized = name.replace("\\", "/")
            for forbidden in [
                "foundation-boot/src/",
                "foundation-release-contracts/src/",
            ] + (
                ["foundation-session/src/", "foundation-storage/src/"] if mobile else []
            ):
                assert forbidden not in normalized, (
                    "Legacy private implementation present: " + name
                )
            for key, expected in required.items():
                if key in normalized:
                    assert isinstance(body, str) and body.encode() == expected, (
                        "Map source differs from frozen dist: " + name
                    )
                    found[key].append(
                        {
                            "source": name,
                            "bytes": len(expected),
                            "sha256": helper.sha(expected),
                        }
                    )
            if isinstance(body, str) and body.encode() == entry.read_bytes():
                entry_matches.append(name)
            if "foundation-release-runtime/src/health-commit.ts" in normalized:
                legacy_forwarders.append(
                    {
                        "source": name,
                        "sha256": (
                            helper.sha(body.encode()) if isinstance(body, str) else None
                        ),
                        "scope": "Compatibility forwarding path; not a second health validator implementation",
                    }
                )
    for name, records in found.items():
        assert len(records) == 1, (
            "Exactly one frozen public implementation required: " + name
        )
    assert entry_matches, "Actual entry sourcesContent missing"
    return {
        "sourceMap": helper.record(file),
        "totalSources": total,
        "publicImplementations": found,
        "actualEntrySourceMatches": entry_matches,
        "compatibilityForwarders": legacy_forwarders,
        "legacyBootAndLeafImplementationCount": 0,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--archives-ledger", required=True, type=Path)
    args = parser.parse_args()
    node = shutil.which("node")
    assert node, "Node24 required on PATH"
    version = subprocess.check_output(
        [node, "-p", "process.versions.node"], text=True
    ).strip()
    assert version.split(".")[0] == "24", "Node24 required"
    out = args.out.resolve()
    allowed = ROOT / "artifacts/foundation-v2/boot-sdk-productization"
    out.relative_to(allowed)
    assert out != allowed
    ledger = args.archives_ledger.resolve()
    ledger_bytes = ledger.read_bytes()
    frozen, archives = archive_members(ledger)
    out.mkdir(parents=True, exist_ok=False)
    before = inputs()
    modules_before = helper.output_tree(ROOT / "artifacts/modules")
    helper.save(out / "inputs-before.json", before)
    helper.save(out / "default-module-output-before.json", modules_before)
    helper.save(
        out / "executed-sources.json",
        [
            {**helper.record(p), "utf8Source": p.read_text()}
            for p in [TOOL, HELPER, ROOT / "tools/release-boundary/verify-js-graph.mjs"]
        ],
    )
    helper.save(
        out / "frozen-public-members.json",
        {
            "ledger": {"path": str(ledger), "sha256": helper.sha(ledger_bytes)},
            "archives": archives,
        },
    )
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("FOUNDATION_", "CORE_FEDERATION_"))
        and k not in ["RNOH_BUNDLE_DEBUG", "HERMES_V1_ENABLED"]
    }
    env.update(CI="1", RAYON_NUM_THREADS="2", NODE_OPTIONS="--max-old-space-size=8192")
    report = {
        "status": "RUNNING",
        "startedAtEpoch": time.time(),
        "node": {"path": node, "version": version},
        "steps": [],
        "scope": "Six actual JS host graphs only; no native/Hermes/device/signing/production runtimeId or signed module acceptance",
        "clearedEnvironmentNames": sorted(set(os.environ) - set(env)),
    }
    helper.save(out / "verification.json", report)
    try:
        for platform in ["android", "ios", "harmony"]:
            for profile in ["internal", "production"]:
                mobile = platform != "harmony"
                cwd = ROOT / "apps" / ("mobile" if mobile else "harmony")
                entry = cwd / (
                    "index.js" if profile == "internal" else "index.production.js"
                )
                target = out / (platform + "-" + profile)
                target.mkdir()
                config = (
                    (
                        "rspack.config.mjs"
                        if profile == "internal"
                        else "rspack.production.mjs"
                    )
                    if mobile
                    else "metro.config.js"
                )
                argv = [
                    node,
                    (
                        "node_modules/@react-native-community/cli/build/bin.js"
                        if mobile
                        else "node_modules/react-native/cli.js"
                    ),
                    "bundle" if mobile else "bundle-harmony",
                    "--dev",
                    "false",
                    "--config",
                    config,
                    "--entry-file",
                    str(entry),
                    "--bundle-output",
                    str(target / "index.bundle"),
                    "--sourcemap-output",
                    str(target / "index.map"),
                    "--assets-dest",
                    str(target / "assets"),
                ]
                if mobile:
                    argv += [
                        "--platform",
                        platform,
                        "--max-workers",
                        "2",
                        "--json",
                        str(target / "stats.json"),
                    ]
                item = {
                    "platform": platform,
                    "profile": profile,
                    "actualEntry": helper.record(entry),
                    "config": helper.record(cwd / config),
                    "cwd": str(cwd.relative_to(ROOT)),
                    "argv": argv,
                    "startedAtEpoch": time.time(),
                }
                report["steps"].append(item)
                helper.save(out / "verification.json", report)
                print(platform + "-" + profile + " running", flush=True)
                with (target / "build.log").open("w") as log:
                    child = subprocess.Popen(
                        argv, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT
                    )
                    item["pid"] = child.pid
                    helper.save(out / "verification.json", report)
                    try:
                        code = child.wait(timeout=600)
                    except BaseException:
                        child.terminate()
                        try:
                            child.wait(timeout=30)
                        except subprocess.TimeoutExpired:
                            child.kill()
                            child.wait()
                        raise
                item.update(exitCode=code, finishedAtEpoch=time.time())
                helper.save(out / "verification.json", report)
                assert code == 0, "Bundle failed; retain build.log: " + str(target)
                assert (target / "index.bundle").stat().st_size > 0
                item["compilerStats"] = (
                    compiler_stats(json.loads((target / "stats.json").read_text()))
                    if mobile
                    else None
                )
                item["compilerEvidence"] = (
                    "Explicit Repack stats fields plus output/map"
                    if mobile
                    else "Actual Metro exit status, complete output/source-map and build.log; no Rspack stats"
                )
                item["graph"] = inspect_map(target / "index.map", frozen, mobile, entry)
                if profile == "production":
                    with (target / "production-membership.json").open("w") as log:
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
                            env=env,
                            stdout=log,
                            check=True,
                        )
                item["outputs"] = [
                    helper.record(p) for p in sorted(target.rglob("*")) if p.is_file()
                ]
                helper.save(out / "verification.json", report)
                print(platform + "-" + profile + " PASS", flush=True)
        report["status"] = "PASSED_SIX_ACTUAL_PUBLIC_BOOT_JS_GRAPHS"
    except BaseException as error:
        report.update(status="FAILED", error=repr(error))
        raise
    finally:
        after = inputs()
        helper.save(out / "inputs-after.json", after)
        modules_after = helper.output_tree(ROOT / "artifacts/modules")
        helper.save(out / "default-module-output-after.json", modules_after)
        drift = {
            k: {"before": before.get(k), "after": after.get(k)}
            for k in before.keys() | after.keys()
            if before.get(k) != after.get(k)
        }
        output_changes = {
            k: {"before": modules_before.get(k), "after": modules_after.get(k)}
            for k in modules_before.keys() | modules_after.keys()
            if modules_before.get(k) != modules_after.get(k)
        }
        report.update(
            inputFileCount=len(before),
            inputDrift=drift,
            defaultModuleOutputChanges=output_changes,
            finishedAtEpoch=time.time(),
            noNativeDeviceOrReceiptGeneration=True,
            archiveLedgerUnchanged=ledger.read_bytes() == ledger_bytes,
        )
        try:
            _, products_after = archive_members(ledger)
            report["frozenArchiveMembersUnchanged"] = products_after == archives
        except BaseException as error:
            report.update(
                frozenArchiveMembersUnchanged=False, archivePostflightError=repr(error)
            )
        if (
            drift
            or not report["archiveLedgerUnchanged"]
            or not report["frozenArchiveMembersUnchanged"]
        ):
            report["status"] = "FAILED_INPUT_DRIFT"
        helper.save(out / "verification.json", report)


if __name__ == "__main__":
    main()
