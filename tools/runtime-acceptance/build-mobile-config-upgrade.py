#!/usr/bin/env python3
"""Main A/I build and exact public Config/Upgrade map acceptance. No device actions."""
import argparse, datetime, hashlib, json, os, shutil, subprocess, tarfile, zipfile
from pathlib import Path

R = Path(__file__).resolve().parents[2]
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)


def sha(file):
    h = hashlib.sha256()
    with Path(file).open("rb") as f:
        for b in iter(lambda: f.read(1048576), b""):
            h.update(b)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    out = args.out_dir.resolve()
    assert not out.exists()
    out.mkdir(parents=True)
    env = {
        **os.environ,
        "PATH": str(NODE.parent) + ":" + os.environ["PATH"],
        "JAVA_HOME": "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "ANDROID_HOME": str(Path.home() / "Library/Android/sdk"),
    }
    ledger = R / "artifacts/foundation-v2/config-upgrade/packages-candidate-r2.json"
    archives = json.loads(ledger.read_text())
    selected = [
        x
        for x in archives
        if x["name"] in ["@foundation/config", "@foundation/app-upgrade"]
    ]
    assert len(selected) == 2
    sdk = {}
    for item in selected:
        folder = (
            R
            / "packages"
            / (
                "foundation-config"
                if item["name"] == "@foundation/config"
                else "foundation-app-upgrade"
            )
        )
        with tarfile.open(item["path"]) as tar:
            for member in tar.getmembers():
                if member.isfile():
                    rel = member.name.removeprefix("package/")
                    assert tar.extractfile(member).read() == (folder / rel).read_bytes()
                    if rel.endswith(".js") and rel.startswith("dist/"):
                        sdk[str((folder / rel).relative_to(R))] = sha(folder / rel)
    assert len(sdk) == 8
    roots = [
        R / "apps/mobile/src",
        R / "apps/mobile/android/app/src",
        R / "apps/mobile/ios/Boilerplate",
        R / "apps/mobile/ios/scripts",
        R / "packages/tooling",
    ]
    for pkg in (R / "packages").iterdir():
        if pkg.is_dir() and pkg.name.startswith("foundation-"):
            roots.extend(
                pkg / x
                for x in ["src", "dist", "android/src", "ios"]
                if (pkg / x).is_dir()
            )
    explicit = [
        "package.json",
        "package-lock.json",
        "foundation.packages.json",
        "apps/mobile/package.json",
        "apps/mobile/yarn.lock",
        "apps/mobile/index.js",
        "apps/mobile/index.production.js",
        "apps/mobile/rspack.config.mjs",
        "apps/mobile/rspack.production.mjs",
        "apps/mobile/babel.config.js",
        "apps/mobile/android/gradle.properties",
        "apps/mobile/android/build.gradle",
        "apps/mobile/android/settings.gradle",
        "apps/mobile/android/app/build.gradle",
        "apps/mobile/ios/Podfile",
        "apps/mobile/ios/Podfile.lock",
        "apps/mobile/ios/Pods/Manifest.lock",
        "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj",
        "tools/release-boundary/verify-js-graph.mjs",
        str(Path(__file__).resolve().relative_to(R)),
    ]

    def snapshot():
        files = {}
        for root in roots:
            for f in root.rglob("*"):
                if f.is_file() and not any(
                    x
                    in [
                        "__pycache__",
                        "node_modules",
                        "Pods",
                        "build",
                        ".gradle",
                        ".cxx",
                        ".hvigor",
                    ]
                    for x in f.relative_to(root).parts
                ):
                    files[str(f.relative_to(R))] = {
                        "bytes": f.stat().st_size,
                        "sha256": sha(f),
                    }
        for rel in explicit:
            f = R / rel
            if f.is_file():
                files[rel] = {"bytes": f.stat().st_size, "sha256": sha(f)}
        return {
            "atUtc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "scope": "Targeted real host/SDK/native source/config/build algorithm and locks, not an immutable OS/whole npm/SDK runner attestation",
            "files": dict(sorted(files.items())),
            "candidateLedgerSha256": sha(ledger),
            "candidateArchiveSha256": {x["name"]: sha(x["path"]) for x in archives},
        }

    before = snapshot()
    (out / "inputs-before.json").write_text(json.dumps(before, indent=2) + "\n")
    (out / "executed-source.json").write_text(
        json.dumps(
            {
                "path": str(Path(__file__).relative_to(R)),
                "sha256": sha(__file__),
                "utf8Source": Path(__file__).read_text(),
                "sdkFromFrozenCandidate": sdk,
            },
            indent=2,
        )
        + "\n"
    )
    report = {
        "status": "RUNNING",
        "candidateLedger": str(ledger),
        "candidateLedgerSha256": sha(ledger),
        "sourceTargets": len(before["files"]),
        "commands": [],
        "products": [],
        "graphs": [],
        "podInstallPerformed": False,
        "devicesOperated": False,
    }

    def command(argv, cwd, label):
        print("START " + label, flush=True)
        with (out / (label + ".log")).open("w") as log:
            r = subprocess.run(
                [str(x) for x in argv],
                cwd=cwd,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": [str(x) for x in argv],
                "cwd": str(cwd),
                "exitCode": r.returncode,
                "log": label + ".log",
                "logSha256": sha(out / (label + ".log")),
            }
        )
        assert r.returncode == 0, label
        print("PASS " + label, flush=True)

    def graph(platform, configuration, mapfile, bundlefile):
        tag = platform + "-" + configuration.lower()
        target = out / (tag + ".map")
        shutil.copyfile(mapfile, target)
        bundle = out / (tag + ".bundle")
        shutil.copyfile(bundlefile, bundle)
        data = json.loads(target.read_text())
        rows = []
        seen = {}
        old = []
        for source, content in zip(data["sources"], data["sourcesContent"]):
            normalized = os.path.normpath(source.replace("\\", "/"))
            if (
                "/packages/foundation-config/src/" in normalized
                or "/packages/foundation-app-upgrade/src/" in normalized
            ):
                old.append(source)
            for rel, digest in sdk.items():
                if normalized.endswith("/" + rel):
                    assert (
                        isinstance(content, str)
                        and hashlib.sha256(content.encode()).hexdigest() == digest
                    ), (tag, rel)
                    seen[rel] = seen.get(rel, 0) + 1
                    rows.append(
                        {
                            "source": source,
                            "physicalPath": str((R / rel).resolve()),
                            "sha256": digest,
                        }
                    )
        assert not old, (tag, old)
        assert set(seen) == set(sdk) and all(n == 1 for n in seen.values()), (tag, seen)
        result = {
            "platform": platform,
            "configuration": configuration,
            "bundleSha256": sha(bundle),
            "mapSha256": sha(target),
            "sources": rows,
            "oldConfigOrUpgradeSrc": old,
            "singlePhysicalSchemaModule": True,
            "scope": "Actual source map has each of the eight frozen SDK dist files exactly once; one Config schema module. No main-device JS realm strictEqual/ABI claim.",
        }
        if configuration == "Production":
            command(
                [
                    NODE,
                    R / "tools/release-boundary/verify-js-graph.mjs",
                    platform,
                    target,
                    bundle,
                ],
                R,
                tag + "-production-membership",
            )
        report["graphs"].append(result)

    try:
        assert (R / "apps/mobile/ios/Podfile.lock").read_bytes() == (
            R / "apps/mobile/ios/Pods/Manifest.lock"
        ).read_bytes(), "Existing Pods out of sync"
        for configuration in ["Debug", "Production"]:
            command(
                ["./gradlew", ":app:assemble" + configuration, "--console=plain"],
                R / "apps/mobile/android",
                "android-" + configuration.lower(),
            )
            apk = R / (
                "apps/mobile/android/app/build/outputs/apk/"
                + configuration.lower()
                + (
                    "/app-production-unsigned.apk"
                    if configuration == "Production"
                    else "/app-debug.apk"
                )
            )
            dst = out / ("Boilerplate-" + configuration.lower() + ".apk")
            shutil.copyfile(apk, dst)
            product = {
                "platform": "android",
                "configuration": configuration,
                "archive": dst.name,
                "sha256": sha(dst),
                "bytes": dst.stat().st_size,
            }
            if configuration == "Production":
                bundle = (
                    R
                    / "apps/mobile/android/app/build/generated/assets/react/production/index.android.bundle"
                )
                with zipfile.ZipFile(dst) as z:
                    assert z.read("assets/index.android.bundle") == bundle.read_bytes()
                graph(
                    "android",
                    configuration,
                    R
                    / "apps/mobile/android/app/build/generated/sourcemaps/react/production/index.android.bundle.map",
                    bundle,
                )
            else:
                product["graphScope"] = (
                    "Debug native host uses Metro; no embedded production JS graph or runtime claimed."
                )
            report["products"].append(product)
        for configuration in ["Release", "Production"]:
            tag = "ios-" + configuration.lower()
            sign = out / (tag + "-signature.json")
            command(
                [
                    NODE,
                    R / "packages/tooling/sign-ios-simulator.mjs",
                    "--configuration",
                    configuration,
                    "--report",
                    sign,
                ],
                R,
                tag,
            )
            signing = json.loads(sign.read_text())
            assert (
                signing["status"] == "LOCAL_SIMULATOR_BUILD_AND_SIGNATURE_PASSED"
                and signing["temporaryEntitlementsRemoved"]
            )
            productdir = (
                R
                / "artifacts/ios-derived/Build/Products"
                / (configuration + "-iphonesimulator")
            )
            app = productdir / "Boilerplate.app"
            assert (
                sha(app / "Boilerplate") == signing["finalArtifact"]["executableSha256"]
            )
            assert (app / "main.jsbundle").read_bytes() == (
                productdir / "main.jsbundle"
            ).read_bytes()
            archive = out / ("Boilerplate-" + configuration.lower() + ".app.tgz")
            command(
                ["tar", "-czf", archive, "-C", productdir, "Boilerplate.app"],
                R,
                tag + "-archive",
            )
            report["products"].append(
                {
                    "platform": "ios",
                    "configuration": configuration,
                    "archive": archive.name,
                    "sha256": sha(archive),
                    "bytes": archive.stat().st_size,
                    "nativeSha256": sha(app / "Boilerplate"),
                    "signatureReport": sign.name,
                    "scope": "Generic Simulator dual-architecture build and LOCALTEST signature, no simulator boot/device signing.",
                }
            )
            graph(
                "ios",
                configuration,
                productdir / "main.jsbundle.map",
                app / "main.jsbundle",
            )
        report["status"] = "PASS_FOUR_MAIN_BUILDS_EIGHT_PUBLIC_DIST_GRAPH"
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        raise
    finally:
        after = snapshot()
        (out / "inputs-after.json").write_text(json.dumps(after, indent=2) + "\n")
        changes = [
            {
                "path": k,
                "before": before["files"].get(k),
                "after": after["files"].get(k),
            }
            for k in sorted(before["files"].keys() | after["files"].keys())
            if before["files"].get(k) != after["files"].get(k)
        ]
        report["inputChanges"] = changes
        report["candidateBytesStable"] = (
            before["candidateArchiveSha256"] == after["candidateArchiveSha256"]
            and before["candidateLedgerSha256"] == after["candidateLedgerSha256"]
        )
        report["userGradlePropertiesStable"] = (
            before["files"]["apps/mobile/android/gradle.properties"]
            == after["files"]["apps/mobile/android/gradle.properties"]
        )
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        report["limits"] = [
            "No devices, store call, OS/native upgrade or production signing",
            "Native implementation/target/permission qualification inherited from AppStore batch; this batch verifies public JS graph and normal gates",
            "Targeted source/lock inputs, not whole OS/SDK immutable runner or exact ABI attestation",
            "Source-map single physical schema module, not main-device runtime class-identity execution",
        ]
        (out / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    if report["inputChanges"] or not report["candidateBytesStable"]:
        print("INPUT DIFFERENCES REQUIRE ATTRIBUTION", flush=True)
    print(report["status"], flush=True)


if __name__ == "__main__":
    main()
