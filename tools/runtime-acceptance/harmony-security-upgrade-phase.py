#!/usr/bin/env python3
"""Versioned .0 -> a frozen repaired Security version from installed archives.

prepare creates an independent repaired shell and reuses recorded next.0 native inputs. phase changes
only the RN acceptance entry, using actual prior runtime tags supplied as JSON.
No SDK/source alias, dependency symlink, device operation or signing override.
"""
import argparse
import hashlib
import json
import os
import pathlib
import subprocess
import tarfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
APP_ID = "org.foundation.securityconsumer"
APP_KEY = "SecurityConsumer"


def sha(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value)


def save(path, value):
    write(path, json.dumps(value, indent=2) + "\n")


def native_env():
    env = dict(
        os.environ,
        DEVECO_SDK_HOME=str(DE / "sdk"),
        JAVA_HOME=str(DE / "jbr/Contents/Home"),
        NODE_HOME=str(DE / "tools/node"),
        RNOH_C_API_ARCH="1",
    )
    env["PATH"] = (
        env["JAVA_HOME"]
        + "/bin:"
        + env["NODE_HOME"]
        + "/bin:"
        + str(DE / "tools/ohpm/bin")
        + ":"
        + env["PATH"]
    )
    return env


def archive_check(archive, installed):
    assert installed.is_dir() and not installed.is_symlink()
    rows = []
    with tarfile.open(archive) as tar:
        for member in tar.getmembers():
            if member.isfile():
                rel = member.name.removeprefix("package/")
                data = tar.extractfile(member).read()
                assert (installed / rel).read_bytes() == data, rel
                rows.append(
                    dict(
                        file=rel,
                        bytes=len(data),
                        sha256=hashlib.sha256(data).hexdigest(),
                    )
                )
    return rows


def snapshot(app):
    return {
        str(path.relative_to(app)): sha(path)
        for path in sorted((app / "harmony").rglob("*"))
        if path.is_file()
        and not any(
            part in {"oh_modules", ".hvigor", "build", ".cxx"} for part in path.parts
        )
        and "rawfile" not in path.parts
        and path.name
        not in {"oh-package-lock.json5", "local.properties", "BuildProfile.ets"}
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["prepare", "phase"])
    parser.add_argument("--work", type=pathlib.Path, required=True)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    parser.add_argument("--archives", type=pathlib.Path)
    parser.add_argument("--old-work", type=pathlib.Path)
    parser.add_argument(
        "--phase",
        choices=[
            "baseline0",
            "upgrade-read",
            "final-read",
            "downgrade0",
            "legacy-verify",
        ],
    )
    parser.add_argument("--config", type=pathlib.Path)
    parser.add_argument("--probe-source", type=pathlib.Path)
    parser.add_argument("--new-version", default="0.1.0-next.2")
    args = parser.parse_args()
    work, out = args.work.resolve(), args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []

    def run(name, argv, cwd, env=None, timeout=360):
        begin = time.time()
        row = dict(
            name=name, argv=list(map(str, argv)), cwd=str(cwd), startedAtUnix=begin
        )
        commands.append(row)
        save(out / "commands.json", commands)
        try:
            result = subprocess.run(
                row["argv"],
                cwd=cwd,
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout,
            )
            code, stdout, stderr = result.returncode, result.stdout, result.stderr
        except subprocess.TimeoutExpired as error:
            code = 124
            stdout = error.stdout or ""
            stderr = error.stderr or ""
            if isinstance(stdout, bytes):
                stdout = stdout.decode(errors="replace")
            if isinstance(stderr, bytes):
                stderr = stderr.decode(errors="replace")
        write(out / (name + ".log"), stdout + "\nSTDERR:\n" + stderr)
        row.update(exitCode=code, seconds=time.time() - begin)
        save(out / "commands.json", commands)
        if code:
            raise RuntimeError(name + " failed, exit " + str(code))

    env = dict(os.environ, PATH=str(NODE.parent) + ":" + os.environ["PATH"])
    try:
        if args.action == "prepare":
            if not args.archives or not args.old_work:
                parser.error("--archives and --old-work required")
            work.mkdir(parents=True, exist_ok=False)
            freeze = args.archives.resolve()
            if args.new_version not in {"0.1.0-next.1", "0.1.0-next.2"}:
                parser.error("Explicit frozen repaired version .1 or .2 required")
            versions = {
                "native-consumer": "0.1.0-next.4",
                "connectivity": "0.1.0-next.1",
                "native-storage": "0.1.0-next.1",
                "native-files": "0.1.0-next.0",
                "native-security": args.new_version,
                "security": args.new_version,
            }
            archives = {
                name: freeze / ("foundation-" + name + "-" + version + ".tgz")
                for name, version in versions.items()
            }
            for name, archive in archives.items():
                with tarfile.open(archive) as tar:
                    package = json.load(tar.extractfile("package/package.json"))
                assert (
                    package["name"] == "@foundation/" + name
                    and package["version"] == versions[name]
                ), name
            old_work = args.old_work.resolve()
            old_prepared = json.loads((old_work / "prepared.json").read_text())
            old_archive = (
                pathlib.Path(old_prepared["archives"])
                / "foundation-native-security-0.1.0-next.0.tgz"
            )
            old_har = old_work / "inputs/native-security.har"
            old_receipt = (
                pathlib.Path(old_prepared["prepareEvidence"])
                / "final-native-security-binary-input.json"
            )
            assert sha(old_har) == json.loads(old_receipt.read_text())["harSHA256"]
            save(
                out / "actual-published-zero-provenance.json",
                dict(
                    archive=dict(file=str(old_archive), sha256=sha(old_archive)),
                    har=dict(file=str(old_har), sha256=sha(old_har)),
                    priorInstalledBinaryReceipt=str(old_receipt),
                    priorInstalledNpmReceipt=str(
                        pathlib.Path(old_prepared["prepareEvidence"])
                        / "installed-library-bytes.json"
                    ),
                    capturedLegacySourceHarUsed=False,
                ),
            )
            rnoh_source = (
                ROOT
                / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
            )
            connectivity = (
                ROOT
                / "artifacts/foundation-v2/connectivity-harmony/foundation-connectivity-0.1.0-next.0.har"
            )
            inputs = [
                pathlib.Path(__file__).resolve(),
                *archives.values(),
                rnoh_source,
                connectivity,
                old_archive,
                old_har,
                old_work / "prepared.json",
                old_receipt,
            ]
            save(
                out / "execution-inputs.json",
                dict(
                    inputs=[
                        dict(file=str(p), bytes=p.stat().st_size, sha256=sha(p))
                        for p in inputs
                    ],
                    dependencyMode="physical npm install with normal shared npm cache; no dependency symlinks",
                    rootNativeSourceUsed=False,
                ),
            )
            rnoh = work / "inputs/react_native_openharmony.har"
            rnoh.parent.mkdir()
            rnoh.write_bytes(rnoh_source.read_bytes())
            tool = work / "tool"
            tool.mkdir()
            save(tool / "package.json", dict(private=True))
            run(
                "install-cli",
                [
                    "npm",
                    "install",
                    "--offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                    archives["native-consumer"],
                ],
                tool,
                env,
            )
            npm = work / "npm"
            npm.mkdir()
            save(
                npm / "package.json",
                dict(
                    name="security-harmony-installed-libraries",
                    private=True,
                    dependencies={
                        "@foundation/" + name: "file:" + str(archives[name])
                        for name in [
                            "native-files",
                            "native-storage",
                            "native-security",
                            "security",
                        ]
                    },
                ),
            )
            run(
                "install-libraries",
                [
                    "npm",
                    "install",
                    "--offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                npm,
                env,
            )
            installed = {
                name: npm / "node_modules/@foundation" / name
                for name in [
                    "native-files",
                    "native-storage",
                    "native-security",
                    "security",
                ]
            }
            save(
                out / "installed-library-bytes.json",
                {
                    name: archive_check(archives[name], path)
                    for name, path in installed.items()
                },
            )

            def project(path, modules, deps):
                save(
                    path / "oh-package.json5",
                    dict(
                        name="security-har-builder",
                        version="0.0.0",
                        modelVersion="5.0.0",
                        license="UNLICENSED",
                        dependencies=deps,
                        overrides={
                            "@rnoh/react-native-openharmony": "file:" + str(rnoh),
                            "@foundation/native-files": deps[
                                "@foundation/native-files"
                            ],
                        },
                    ),
                )
                save(
                    path / "build-profile.json5",
                    dict(
                        app=dict(
                            products=[
                                dict(
                                    name="default",
                                    compatibleSdkVersion="5.0.0(12)",
                                    targetSdkVersion="6.1.1(24)",
                                    compileSdkVersion="6.1.1(24)",
                                    runtimeOS="HarmonyOS",
                                    buildOption=dict(nativeCompiler="BiSheng"),
                                )
                            ],
                            buildModeSet=[dict(name="release")],
                            signingConfigs=[],
                        ),
                        modules=modules,
                    ),
                )
                save(
                    path / "hvigor/hvigor-config.json5",
                    dict(modelVersion="5.0.0", dependencies={}),
                )
                write(
                    path / "hvigorfile.ts",
                    "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
                )
                save(
                    path / "AppScope/app.json5",
                    dict(
                        app=dict(
                            bundleName="org.foundation.securityharbuilder",
                            vendor="consumer",
                            versionCode=1,
                            versionName="0.0.0",
                            icon="$media:app_icon",
                            label="$string:app_name",
                        )
                    ),
                )
                save(
                    path / "AppScope/resources/base/element/string.json",
                    dict(string=[dict(name="app_name", value="Security HAR builder")]),
                )
                write(
                    path / "AppScope/resources/base/media/app_icon.svg",
                    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
                )

            modules = [
                dict(
                    name="foundation_native_" + name,
                    srcPath=str(installed["native-" + name] / "harmony"),
                    targets=[dict(name="default", applyToProducts=["default"])],
                )
                for name in ["files", "security"]
            ]
            har_project = work / "har-project"
            deps = {
                "@rnoh/react-native-openharmony": "file:" + str(rnoh),
                "@foundation/native-files": "file:"
                + str(installed["native-files"] / "harmony"),
                "@foundation/native-security": "file:"
                + str(installed["native-security"] / "harmony"),
            }
            project(har_project, modules, deps)
            run(
                "ohpm-har",
                [DE / "tools/ohpm/bin/ohpm", "install"],
                har_project,
                native_env(),
            )
            for name in ["files", "security"]:
                run(
                    name + "-har-build",
                    [
                        DE / "tools/node/bin/node",
                        DE / "tools/hvigor/bin/hvigorw.js",
                        "--mode",
                        "module",
                        "-p",
                        "product=default",
                        "-p",
                        "module=foundation_native_" + name + "@default",
                        "-p",
                        "buildMode=release",
                        "assembleHar",
                        "--no-daemon",
                    ],
                    har_project,
                    native_env(),
                )
                product = installed["native-" + name] / (
                    "harmony/build/default/outputs/default/foundation_native_"
                    + name
                    + ".har"
                )
                dest = work / ("inputs/native-" + name + ".har")
                dest.write_bytes(product.read_bytes())
                (out / ("native-" + name + "-from-final-npm.har")).write_bytes(
                    product.read_bytes()
                )

            cli_bin = tool / "node_modules/.bin/foundation-native-consumer"
            snapshots = {}
            for name, har in [("final", work / "inputs/native-security.har")]:
                app = work / (APP_KEY if name == "final" else "LegacyNative")
                run(
                    "generate-" + name,
                    [
                        NODE,
                        cli_bin,
                        "--destination",
                        app,
                        "--name",
                        APP_KEY,
                        "--application-id",
                        APP_ID,
                        "--package",
                        archives["connectivity"],
                        "--platforms",
                        "harmony",
                        "--rnoh-har",
                        rnoh,
                        "--connectivity-har",
                        connectivity,
                        "--security-har",
                        har,
                        "--files-har",
                        work / "inputs/native-files.har",
                    ],
                    tool,
                    env,
                )
                snapshots[name] = snapshot(app)
                run(
                    "ohpm-" + name,
                    [DE / "tools/ohpm/bin/ohpm", "install"],
                    app / "harmony",
                    native_env(),
                )
                for capability, binary in [
                    ("native-security", har),
                    ("native-files", work / "inputs/native-files.har"),
                ]:
                    target = (
                        app / "harmony/oh_modules/@foundation" / capability
                    ).resolve()
                    members = archive_check(binary, target)
                    save(
                        out / (name + "-" + capability + "-binary-input.json"),
                        dict(
                            harSHA256=sha(binary),
                            installedMembers=members,
                            topLevelLock=(
                                app / "harmony/oh-package-lock.json5"
                            ).read_text(),
                            embeddedBuildLock=(
                                target / "oh-package-lock.json5"
                            ).read_text(),
                            explicitRnohOverride=str(rnoh),
                            binaryHAROnly=True,
                            rootSourceDependency=False,
                        ),
                    )
            app = work / APP_KEY
            manifest = json.loads((app / "package.json").read_text())
            manifest["dependencies"].update(
                {
                    "@foundation/" + name: "file:" + str(archive)
                    for name, archive in archives.items()
                    if name != "native-consumer"
                }
            )
            save(app / "package.json", manifest)
            run(
                "physical-consumer-npm-install",
                [
                    "npm",
                    "install",
                    "--prefer-offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                app,
                env,
            )
            save(
                out / "consumer-installed-bytes.json",
                {
                    name: archive_check(
                        archive, app / "node_modules/@foundation" / name
                    )
                    for name, archive in archives.items()
                    if name != "native-consumer"
                },
            )
            save(
                out / "consumer-npm-lock.json",
                json.loads((app / "package-lock.json").read_text()),
            )
            for name in ["native-security", "native-files"]:
                native = app / "node_modules/@foundation" / name / "harmony"
                native.rename(work / ("quarantined-" + name))
            write(
                app / "metro.acceptance.cjs",
                "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
            )
            raw = app / "harmony/entry/src/main/resources/rawfile"
            run(
                "original-metro",
                [
                    NODE,
                    app / "node_modules/react-native/cli.js",
                    "bundle-harmony",
                    "--config",
                    "metro.acceptance.cjs",
                    "--entry-file",
                    "index.js",
                    "--dev",
                    "false",
                    "--bundle-output",
                    raw / "bundle.harmony.js",
                    "--sourcemap-output",
                    out / "original.bundle.map",
                    "--assets-dest",
                    raw / "assets",
                ],
                app,
                env,
            )
            run(
                "original-hap",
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
                app / "harmony",
                native_env(),
            )
            original = out / "original-generated-security-consumer-unsigned.hap"
            original.write_bytes(
                (
                    app
                    / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
                ).read_bytes()
            )
            assert snapshot(app) == snapshots["final"]
            save(
                out / "original-product.json",
                dict(
                    hap=dict(
                        file=str(original),
                        bytes=original.stat().st_size,
                        sha256=sha(original),
                    ),
                    bundleSHA256=sha(raw / "bundle.harmony.js"),
                    nativeUnmodified=True,
                    entryUnmodified=True,
                    capabilityRegistration="final native Security+Files, default sample remains Connectivity",
                ),
            )
            assert snapshot(old_work / APP_KEY) == old_prepared["snapshots"]["final"]
            save(
                work / "prepared.json",
                dict(
                    archives=str(freeze),
                    snapshots=snapshots,
                    oldWork=str(old_work),
                    oldNativeSnapshot=old_prepared["snapshots"]["final"],
                    appId=APP_ID,
                    appKey=APP_KEY,
                    prepareEvidence=str(out),
                    versions=versions,
                    nativeSourceQuarantined=True,
                    originalNpmInputs=[
                        dict(file=str(p), sha256=sha(p)) for p in inputs
                    ],
                ),
            )
            save(
                out / "verification.json",
                dict(
                    status="PASS_FINAL_INSTALLED_LIBRARIES_TO_HAR_AND_INSTALLED_CLI_BINARY_HAR_SHELLS",
                    nativeHostUnmodified=True,
                    finalSourceQuarantined=True,
                    oldActualNpmVersion="0.1.0-next.0",
                    newActualNpmVersion=versions["native-security"],
                    dependencySymlinks=False,
                    generator="0.1.0-next.4",
                    runtimePending=True,
                    work=str(work),
                ),
            )
        else:
            if not args.phase or not args.config:
                parser.error("--phase and --config required")
            prepared = json.loads((work / "prepared.json").read_text())
            assert all(
                sha(row["file"]) == row["sha256"]
                for row in prepared["originalNpmInputs"]
            )
            phase = args.phase
            app = work / APP_KEY
            profile = "old" if phase in ["baseline0", "downgrade0"] else "final"
            host = (
                pathlib.Path(prepared["oldWork"]) / APP_KEY if profile == "old" else app
            )
            config = json.loads(args.config.read_text())
            assert (
                config["componentName"] == APP_KEY
                and config["phase"] == phase
                and config["platform"] == "harmony"
            )
            probe = (
                ROOT / "tools/runtime-acceptance/harmony-security-upgrade-probe.js"
                if phase in ["baseline0", "upgrade-read", "downgrade0"]
                else (
                    args.probe_source.resolve()
                    if args.probe_source
                    else ROOT / "tools/runtime-acceptance/security-probe.js"
                )
            )
            input_rows = [
                dict(file=str(p.resolve()), sha256=sha(p))
                for p in [pathlib.Path(__file__), probe, args.config]
            ]
            save(
                out / "execution-inputs.json",
                dict(
                    inputs=input_rows,
                    phase=phase,
                    nativeProfile=profile,
                    nativeHostModified=False,
                ),
            )
            write(app / "security-probe.js", probe.read_text())
            write(
                app / "entry.security.js",
                "globalThis.__FOUNDATION_SECURITY_PROBE__="
                + json.dumps(config, ensure_ascii=False)
                + ";require('./security-probe');\n",
            )
            raw = host / "harmony/entry/src/main/resources/rawfile"
            run(
                "metro-" + phase,
                [
                    NODE,
                    app / "node_modules/react-native/cli.js",
                    "bundle-harmony",
                    "--config",
                    "metro.acceptance.cjs",
                    "--entry-file",
                    "entry.security.js",
                    "--dev",
                    "false",
                    "--bundle-output",
                    raw / "bundle.harmony.js",
                    "--sourcemap-output",
                    out / "bundle.map",
                    "--assets-dest",
                    raw / "assets",
                ],
                app,
                env,
            )
            run(
                "hap-" + phase,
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
                host / "harmony",
                native_env(),
            )
            hap = (
                host
                / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
            )
            dest = out / (phase + "-unsigned.hap")
            dest.write_bytes(hap.read_bytes())
            assert snapshot(host) == (
                prepared["oldNativeSnapshot"]
                if profile == "old"
                else prepared["snapshots"]["final"]
            )
            source_map = json.loads((out / "bundle.map").read_text())
            security_sources = [
                source
                for source in source_map["sources"]
                if "foundation/security/" in source or "foundation-security/" in source
            ]
            assert any(
                "/node_modules/@foundation/security/dist/index.js" in source
                for source in security_sources
            ), security_sources
            assert not any(
                "/foundation-security/src/" in source
                for source in source_map["sources"]
            )
            save(
                out / "product.json",
                dict(
                    status="PASS_UNMODIFIED_GENERATED_NATIVE_HAP_WITH_TEST_ONLY_JS_ENTRY",
                    phase=phase,
                    appId=APP_ID,
                    nativeProfile=profile,
                    hap=dict(
                        file=str(dest), bytes=dest.stat().st_size, sha256=sha(dest)
                    ),
                    bundle=dict(
                        bytes=(raw / "bundle.harmony.js").stat().st_size,
                        sha256=sha(raw / "bundle.harmony.js"),
                    ),
                    generatedNativeUnmodified=True,
                    sourceNativeTreesAbsent=True,
                    securitySources=security_sources,
                    publicSdkVersion=json.loads(
                        (
                            app / "node_modules/@foundation/security/package.json"
                        ).read_text()
                    )["version"],
                    nativeSecurityVersion=(
                        prepared.get("versions", {}).get(
                            "native-security", "0.1.0-next.1"
                        )
                        if profile == "final"
                        else "0.1.0-next.0"
                    ),
                    binarySecurityHarSHA256=sha(
                        (
                            pathlib.Path(prepared["oldWork"])
                            if profile == "old"
                            else work
                        )
                        / "inputs/native-security.har"
                    ),
                ),
            )
            assert all(sha(row["file"]) == row["sha256"] for row in input_rows)
    except Exception as error:
        save(out / "failure.json", dict(type=type(error).__name__, error=str(error)))
        raise
    finally:
        paths = [
            path
            for path in out.rglob("*")
            if path.is_file() and path.name != "SHA256SUMS"
        ]
        write(
            out / "SHA256SUMS",
            "".join(
                sha(path) + "  " + str(path.relative_to(out)) + "\n"
                for path in sorted(paths)
            ),
        )


if __name__ == "__main__":
    main()
