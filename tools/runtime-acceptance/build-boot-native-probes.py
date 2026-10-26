#!/usr/bin/env python3
"""Prepare immutable test JS and identity-preserving Simulator app copies; no OS."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PRODUCTS = {
    "external-android": (
        "artifacts/foundation-v2/native-boot-consumers/installed-r6/android-debug.apk",
        "2746a5732b26d7b5478f534b3d626194666a5eaced666c41c7e5982dd40334e3",
    ),
    "external-ios": (
        "artifacts/foundation-v2/native-boot-consumers/installed-r6/ios-release.app.tgz",
        "1a2cf41143ce36255c84a1ce97c9295836362d0a95081caa8c103e4b2ba8d5ac",
    ),
    "main-old-android": (
        "artifacts/foundation-v2/config-upgrade/main-mobile/Boilerplate-debug.apk",
        "8cf9bcdf71d79f7304ba773857e4312cf423254d86b21c11d86f4b2bc0aee97f",
    ),
    "main-new-android": (
        "artifacts/foundation-v2/native-boot-library/mobile/build-r1/android-debug-default.apk",
        "b8dd843152c7f769442a322080943aac14f5b62f2651b8a67bcee07114d86332",
    ),
    "main-old-ios": (
        "artifacts/foundation-v2/config-upgrade/main-mobile/Boilerplate-release.app.tgz",
        "1a4355f43cfdf1525426a4c21ecc924c48bcb77a949401bb63df424ed87f1f3c",
    ),
    "main-new-ios": (
        "artifacts/foundation-v2/native-boot-library/mobile/build-r1/ios-release.app.tgz",
        "52fa699654d834d84ad4831d638396f529e348fb8143fd2810980bbe5fbb6e01",
    ),
}


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def extract_app(archive, destination):
    # macOS tar preserves safe Framework symlinks; prevalidate every target.
    with tarfile.open(archive) as tf:
        for member in tf.getmembers():
            name = Path(member.name)
            assert not name.is_absolute() and ".." not in name.parts
            if member.issym():
                assert not Path(member.linkname).is_absolute()
                (destination / name).parent.joinpath(
                    member.linkname
                ).resolve().relative_to(destination)
            if member.islnk():
                (destination / member.linkname).resolve().relative_to(destination)
    subprocess.run(["tar", "-xzf", str(archive), "-C", str(destination)], check=True)
    apps = [p for p in destination.iterdir() if p.is_dir() and p.suffix == ".app"]
    assert len(apps) == 1
    return apps[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--consumer-report", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--port", type=int, default=38184)
    args = parser.parse_args()
    assert 1024 < args.port < 65535
    out = args.output.resolve()
    out.relative_to(ROOT / "artifacts/foundation-v2/native-boot-consumers")
    out.mkdir(parents=True, exist_ok=False)
    built = json.loads(args.consumer_report.read_text())
    assert built["status"] == "PASSED_PHYSICAL_INSTALLED_NATIVE_BUILDS_NOT_OS"
    app = Path(built["workspace"]) / "NativeBootConsumer"
    assert app.is_dir() and not app.is_symlink()
    node = shutil.which("node")
    assert node and subprocess.check_output([node, "--version"], text=True).startswith(
        "v24."
    )
    work = Path(
        tempfile.mkdtemp(prefix="foundation-boot-native-probe-build-")
    ).resolve()
    run_id = "boot-native-" + str(int(datetime.datetime.now().timestamp() * 1000))
    report = {
        "status": "RUNNING",
        "runId": run_id,
        "port": args.port,
        "sourceInputs": {},
        "commands": [],
        "products": {},
        "originalProducts": {},
        "scope": "Test-only JS bundles/apps; actual native original archives unchanged. No OS execution.",
    }
    sources = [
        Path(__file__).resolve(),
        Path(__file__).with_name("boot-native-probe.js"),
        Path(__file__).with_name("prepare-boot-ios.mjs"),
        Path(__file__).with_name("boot-native-runtime.py"),
        Path(__file__).with_name("build_boot_probe_support.py"),
        ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs",
    ]
    for path in sources:
        report["sourceInputs"][str(path.relative_to(ROOT))] = {
            "sha256": sha(path),
            "utf8": path.read_text(),
        }

    def save():
        (out / "verification.json").write_text(json.dumps(report, indent=2) + "\n")

    def run(label, argv, timeout=180):
        log = out / (label + ".log")
        with log.open("wb") as handle:
            result = subprocess.run(
                list(map(str, argv)),
                cwd=app,
                stdout=handle,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, argv)),
                "exitCode": result.returncode,
                "log": str(log.relative_to(ROOT)),
                "logSha256": sha(log),
            }
        )
        save()
        assert result.returncode == 0, label

    try:
        for name, (file, expected) in PRODUCTS.items():
            path = ROOT / file
            assert sha(path) == expected, name
            report["originalProducts"][name] = {
                "path": file,
                "sha256": expected,
                "bytes": path.stat().st_size,
            }
        # Actual shared RN dependencies are the physically installed frozen R6
        # consumer. No Root SDK aliases or copied node_modules are introduced.
        report["consumerReportSha256"] = sha(args.consumer_report)
        report["physicalReactNative"] = {
            "root": str(app / "node_modules/react-native"),
            "packageSha256": sha(app / "node_modules/react-native/package.json"),
        }
        config = work / "metro.config.cjs"
        consumer_require = (
            "require('node:module').createRequire("
            + json.dumps(str(app / "package.json"))
            + ")"
        )
        config.write_text(
            "const consumerRequire="
            + consumer_require
            + ";const {getDefaultConfig,mergeConfig}=consumerRequire('@react-native/metro-config');module.exports=mergeConfig(getDefaultConfig("
            + json.dumps(str(app))
            + "),{projectRoot:"
            + json.dumps(str(work))
            + ",watchFolders:["
            + json.dumps(str(app))
            + "],resolver:{nodeModulesPaths:["
            + json.dumps(str(app / "node_modules"))
            + "]}});\n"
        )
        (work / "babel.config.cjs").write_text(
            "const consumerRequire="
            + consumer_require
            + ";module.exports={presets:[consumerRequire.resolve('@react-native/babel-preset')]};\n"
        )
        report["testToolConfigurationSources"] = {
            "metroUTF8": config.read_text(),
            "babelUTF8": (work / "babel.config.cjs").read_text(),
        }
        shutil.copy2(
            Path(__file__).with_name("boot-native-probe.js"), work / "probe.js"
        )
        for platform in ["android", "ios"]:
            product_dir = out / platform
            product_dir.mkdir()
            frame = {
                "runId": run_id,
                "platform": platform,
                "endpoint": "http://127.0.0.1:" + str(args.port),
            }
            entry = work / (platform + ".js")
            entry.write_text(
                "globalThis.__FOUNDATION_BOOT_PROBE__="
                + json.dumps(frame)
                + ";require('./probe.js');\n"
            )
            report.setdefault("testEntrySources", {})[platform] = {
                "utf8": entry.read_text(),
                "sha256": sha(entry),
            }
            bundle, source_map = product_dir / "index.bundle", product_dir / "index.map"
            run(
                "metro-offline-" + platform,
                [
                    node,
                    app / "node_modules/react-native/cli.js",
                    "bundle",
                    "--platform",
                    platform,
                    "--dev",
                    "false",
                    "--entry-file",
                    entry,
                    "--bundle-output",
                    bundle,
                    "--sourcemap-output",
                    source_map,
                    "--config",
                    config,
                ],
                timeout=300,
            )
            assert bundle.stat().st_size > 0
            mapped = json.loads(source_map.read_text())
            matches = [
                i
                for i, name in enumerate(mapped["sources"])
                if name.endswith("probe.js")
            ]
            assert (
                len(matches) == 1
                and mapped["sourcesContent"][matches[0]]
                == (work / "probe.js").read_text()
            )
            report["products"][platform + "-bundle"] = {
                "path": str(bundle.relative_to(ROOT)),
                "sha256": sha(bundle),
                "bytes": bundle.stat().st_size,
            }
            report["products"][platform + "-map"] = {
                "path": str(source_map.relative_to(ROOT)),
                "sha256": sha(source_map),
                "bytes": source_map.stat().st_size,
            }
        for name in ["external-ios", "main-old-ios", "main-new-ios"]:
            directory = work / name
            directory.mkdir()
            original = extract_app(ROOT / PRODUCTS[name][0], directory)
            target = work / (name + ".app")
            proof = out / (name + "-test-js-proof.json")
            run(
                name + "-js-only-simulator-copy",
                [
                    node,
                    Path(__file__).with_name("prepare-boot-ios.mjs"),
                    original,
                    out / "ios/index.bundle",
                    target,
                    proof,
                ],
            )
            archive = out / (name + ".app.tgz")
            run(
                name + "-archive",
                ["tar", "-czf", archive, "-C", target.parent, target.name],
            )
            report["products"][name] = {
                "path": str(archive.relative_to(ROOT)),
                "sha256": sha(archive),
                "bytes": archive.stat().st_size,
                "nativeProof": str(proof.relative_to(ROOT)),
                "nativeProofSha256": sha(proof),
            }
        for path in sources:
            assert (
                sha(path)
                == report["sourceInputs"][str(path.relative_to(ROOT))]["sha256"]
            )
        for file, expected in PRODUCTS.values():
            assert sha(ROOT / file) == expected
        report["status"] = "PASSED_TEST_JS_PREPARATION_NO_OS"
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
        raise
    finally:
        shutil.rmtree(work)
        report["cleanup"] = {
            "temporaryWorkspaceRemoved": not work.exists(),
            "devicesStarted": False,
            "nativeSourcesChanged": False,
        }
        save()


if __name__ == "__main__":
    main()
