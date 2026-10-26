#!/usr/bin/env python3
"""Narrow H consumer continuation after R1 actual builds/collector filename failure."""
import argparse, hashlib, importlib.util, json, os, pathlib, shutil, subprocess, time, datetime, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
APP = "org.example.appstoreconsumer"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def save(p, x):
    p.write_text(json.dumps(x, indent=2) + "\n")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--r1-report", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    a = p.parse_args()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    prior_path = a.r1_report.resolve()
    prior = json.loads(prior_path.read_text())
    work = pathlib.Path(prior["workspace"])
    assert (
        work.is_dir()
        and work.name.startswith("foundation-appstore-installed-")
        and not work.is_symlink()
        and not work.is_relative_to(ROOT)
    )
    marker = json.loads((work / "owned.json").read_text())
    assert (
        marker["purpose"] == "appstore-installed-archive-consumer"
        and marker["appId"] == prior["appId"] == APP
        and marker["out"] == str(prior_path.parent)
    )
    assert (
        prior["status"] == "FAILED"
        and "Actual entry compiler projectConfig not found" in prior["error"]
    )
    assert any(
        x["name"] == "harmony-default-hap" and x.get("exitCode") == 0
        for x in prior["commands"]
    )
    for row in prior["candidateLedger"]["archives"]:
        assert sha(row["path"]) == row["sha256"]
    helper_path = pathlib.Path(__file__).with_name("app-store-harmony-consumer.py")
    spec = importlib.util.spec_from_file_location(
        "appstore_h_followup_helpers", helper_path
    )
    h = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(h)
    hw = work / "harmony-fixture"
    app = hw / "AppStoreConsumer"
    names = ["connectivity", "native-lifecycle", "native-app-store"]
    hars = {n: hw / "inputs" / (n + ".har") for n in names}
    archives = {
        x["name"].split("/")[1]: pathlib.Path(x["path"])
        for x in prior["candidateLedger"]["archives"]
    }
    binary = json.loads(
        (prior_path.parent / "harmony-binary-ohpm-inputs.json").read_text()
    )
    quarantine = json.loads(
        (prior_path.parent / "harmony-source-quarantine.json").read_text()
    )["paths"]
    assert all(
        not pathlib.Path(x["original"]).exists()
        and pathlib.Path(x["quarantine"]).exists()
        for x in quarantine
    )
    assert sha(app / "index.js") == prior["harmonyJs"]["entrySha256"]
    assert (
        sha(app / "harmony/entry/src/main/resources/rawfile/bundle.harmony.js")
        == prior["harmonyJs"]["bundleSha256"]
    )
    provider = app / "harmony/entry/src/main/ets/PackageProvider.ets"
    default = provider.read_text()
    expected = next(
        x["afterUtf8"]
        for x in prior["adapters"]["harmony-default"]["files"]
        if x["path"].endswith("PackageProvider.ets")
    )
    assert (
        default == expected
        and "FoundationAppStoreConfiguration.configure" not in default
    )
    for n in names:
        assert sha(hars[n]) == binary["capabilities"][n]["binarySha256"]
        h.compare(hars[n], pathlib.Path(binary["capabilities"][n]["resolved"]))
        for label, base in [("builder", hw / "libraries"), ("consumer", app)]:
            h.compare(
                archives[n],
                base / "node_modules/@foundation" / n,
                hw / ("quarantined-" + label + "-" + n),
            )
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "scope": "H-only followup in same owned installed consumer. R1 already compiled default HAP; its post-build filename locator failed. R1 remains FAILED. This report repeats only H default incremental build, fixes actual collector location, then builds trusted fixture. No A/I rebuild and not a single all-platform execution.",
        "appId": APP,
        "workspace": str(work),
        "prior": {
            "path": str(prior_path),
            "sha256": sha(prior_path),
            "preservedStatus": prior["status"],
        },
        "sourceAtStart": [
            {"path": str(f.resolve()), "sha256": sha(f), "utf8": f.read_text()}
            for f in [pathlib.Path(__file__), helper_path]
        ],
        "candidateLedger": prior["candidateLedger"],
        "commands": [],
        "products": {},
        "inputNativeAndJsBytesCheckedBeforeFollowup": True,
    }
    env = dict(
        os.environ,
        PATH=str(DE / "jbr/Contents/Home/bin")
        + ":"
        + str(DE / "tools/node/bin")
        + ":"
        + str(DE / "tools/ohpm/bin")
        + ":"
        + os.environ["PATH"],
        DEVECO_SDK_HOME=str(DE / "sdk"),
        JAVA_HOME=str(DE / "jbr/Contents/Home"),
        NODE_HOME=str(DE / "tools/node"),
        RNOH_C_API_ARCH="1",
    )

    def persist():
        save(out / "verification.json", report)

    def run(name, args, timeout=900):
        row = {
            "name": name,
            "argv": list(map(str, args)),
            "cwd": str(app / "harmony"),
            "startedAtUnix": time.time(),
        }
        report["commands"].append(row)
        persist()
        print(name, flush=True)
        r = subprocess.run(
            row["argv"],
            cwd=app / "harmony",
            env=env,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=timeout,
        )
        (out / (name + ".log")).write_text(r.stdout)
        row.update(
            exitCode=r.returncode,
            logSha256=sha(out / (name + ".log")),
            seconds=time.time() - row["startedAtUnix"],
        )
        persist()
        assert r.returncode == 0, (name, r.stdout[-1800:])
        return r.stdout

    try:
        for variant in ["default", "fixture"]:
            if variant == "fixture":
                configured = default.replace(
                    "FoundationAppStorePackage }",
                    "FoundationAppStorePackage, FoundationAppStoreConfiguration, AppStoreScope, AppStoreTarget, TrustedAppStoreConfiguration }",
                )
                configured = configured.replace(
                    "export function getRNOHPackages",
                    h.CATALOG + "\nexport function getRNOHPackages",
                )
                configured = configured.replace(
                    "  return [",
                    "  FoundationAppStoreConfiguration.configure(new FixtureConfiguration());\n  return [",
                    1,
                )
                provider.write_text(configured)
                report["fixtureNativeAdapter"] = {
                    "beforeUtf8": default,
                    "afterUtf8": configured,
                    "scope": "Only trusted compiled native configuration with concrete classes implementing public interfaces; no capability implementation copy and no JS setter.",
                }
                persist()
            run(
                variant + "-hap",
                [
                    DE / "tools/node/bin/node",
                    DE / "tools/hvigor/bin/hvigorw.js",
                    "--mode",
                    "module",
                    "-p",
                    "product=default",
                    "-p",
                    "module=entry@default",
                    "-p",
                    "buildMode=release",
                    "assembleHap",
                    "--no-daemon",
                ],
            )
            configs = []
            for name in ["projectConfig.json", "project-config.json"]:
                for f in (app / "harmony").rglob(name):
                    try:
                        c = json.loads(f.read_text())
                    except (ValueError, UnicodeDecodeError):
                        continue
                    if (
                        isinstance(c.get("modulePath"), str)
                        and pathlib.Path(c["modulePath"]).resolve()
                        == (app / "harmony/entry").resolve()
                        and c.get("moduleType") == "entry"
                    ):
                        configs.append((f, c))
            assert configs, "No actual compiler config with matching entry identity"
            f, c = configs[-1]
            roots = {
                k: v
                for k, v in c["pkgNameToPkgBriefInfo"].items()
                if k.startswith("@foundation/")
            }
            assert set(roots) == {"@foundation/" + n for n in names}
            for n in names:
                assert pathlib.Path(
                    roots["@foundation/" + n]["pkgRoot"]
                ).resolve() == pathlib.Path(binary["capabilities"][n]["resolved"])
            assert all(not pathlib.Path(x["original"]).exists() for x in quarantine)
            dependency_proof = []
            for ninja_file in sorted((app / "harmony/entry/.cxx").rglob("build.ninja")):
                if ninja_file.parent.name not in ["arm64-v8a", "x86_64"]:
                    continue
                deps = run(
                    variant + "-compiled-header-deps-" + ninja_file.parent.name,
                    [
                        DE
                        / "sdk/default/openharmony/native/build-tools/cmake/bin/ninja",
                        "-C",
                        ninja_file.parent,
                        "-t",
                        "deps",
                        "CMakeFiles/rnoh_app.dir/PackageProvider.cpp.o",
                    ],
                )
                headers = [
                    pathlib.Path(line.strip())
                    for line in deps.splitlines()
                    if line.strip().endswith("/FoundationAppStorePackage.h")
                ]
                assert (
                    len(headers) == 1
                    and headers[0].resolve()
                    == pathlib.Path(
                        binary["capabilities"]["native-app-store"]["resolved"]
                    )
                    / "src/main/cpp/FoundationAppStorePackage.h"
                )
                obj = (
                    ninja_file.parent / "CMakeFiles/rnoh_app.dir/PackageProvider.cpp.o"
                )
                assert obj.is_file()
                dependency_proof.append(
                    {
                        "abi": ninja_file.parent.name,
                        "actualCompiledObjectSha256": sha(obj),
                        "installedPublicHeader": str(headers[0].resolve()),
                        "installedPublicHeaderSha256": sha(headers[0]),
                        "scope": "Actual Ninja recorded PackageProvider.cpp.o header dependency from binary-installed OHPM package.",
                    }
                )
            assert len(dependency_proof) == 2
            save(out / (variant + "-cpp-header-dependencies.json"), dependency_proof)
            save(
                out / (variant + "-compiler-roots.json"),
                {
                    "actualCompilerConfigPath": str(f),
                    "actualCompilerConfigSha256": sha(f),
                    "actualModulePath": c["modulePath"],
                    "canonicalLifecycleCount": 1,
                    "foundationCompilerRoots": roots,
                    "allNpmHarmonySourcesAbsentDuringCompile": True,
                },
            )
            dest = out / ("appstore-" + variant + "-unsigned.hap")
            shutil.copyfile(
                app
                / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap",
                dest,
            )
            with zipfile.ZipFile(dest) as z:
                meta = json.loads(z.read("module.json"))
                assert meta["app"]["bundleName"] == APP
                native = []
                for i, n in enumerate(
                    x for x in z.namelist() if x.endswith("/librnoh_app.so")
                ):
                    b = z.read(n)
                    assert b"FoundationAppStore" in b
                    temp = hw / ("inspect-followup-" + str(i) + ".so")
                    temp.write_bytes(b)
                    symbols = run(
                        variant + "-native-symbols-" + str(i),
                        [
                            DE / "sdk/default/openharmony/native/llvm/bin/llvm-nm",
                            "-D",
                            "--demangle",
                            temp,
                        ],
                    )
                    temp.unlink()
                    assert "foundation::appstore::AppStoreModule" in symbols
                    native.append(
                        {
                            "hapMember": n,
                            "sha256": hashlib.sha256(b).hexdigest(),
                            "appStoreDynamicRttiPresent": True,
                            "staticSymbolTable": "Release stripped; use actual dynamic RTTI and compiler dependencies, not static nm requirement",
                        }
                    )
                assert len(native) == 2
                assert (
                    hashlib.sha256(
                        z.read("resources/rawfile/bundle.harmony.js")
                    ).hexdigest()
                    == prior["harmonyJs"]["bundleSha256"]
                )
            report["products"][variant] = {
                "path": str(dest),
                "sha256": sha(dest),
                "bytes": dest.stat().st_size,
                "native": native,
                "bundleSha256": prior["harmonyJs"]["bundleSha256"],
                "cppHeaderConsumedByCompleteHapBuild": True,
                "signed": False,
            }
            persist()
        for n in names:
            for label, base in [("builder", hw / "libraries"), ("consumer", app)]:
                h.compare(
                    archives[n],
                    base / "node_modules/@foundation" / n,
                    hw / ("quarantined-" + label + "-" + n),
                )
        for row in prior["candidateLedger"]["archives"]:
            assert sha(row["path"]) == row["sha256"]
        assert (
            sha(app / "index.js") == prior["harmonyJs"]["entrySha256"]
            and sha(prior_path) == report["prior"]["sha256"]
        )
        report["status"] = (
            "PASSED_H_ONLY_INSTALLED_BINARY_CONSUMER_DEFAULT_AND_FIXTURE_BUILDS"
        )
        report["canonicalLifecycleCount"] = 1
        report["realOSVerified"] = False
        report["defaultExpectedError"] = "E_UNSUPPORTED"
    except Exception as ex:
        report["status"] = "FAILED"
        report["error"] = repr(ex)
        raise
    finally:
        report["cleanup"] = {
            "ownedWorkspaceRetainedForCoordinatedReview": True,
            "sharedCachesRetained": True,
            "noDevicesStarted": True,
            "temporaryInspectionSoRemoved": not list(hw.glob("inspect-followup-*.so")),
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
