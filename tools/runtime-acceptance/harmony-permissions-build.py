#!/usr/bin/env python3
"""Test-only physical npm -> HAR -> binary-HAR thin-host build; no device/signing."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import time

ROOT = Path(__file__).resolve().parents[2]
DE = Path("/Applications/DevEco-Studio.app/Contents")
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def save(p, value):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(value, indent=2) + "\n")


def write(p, text):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)


def members(archive, installed):
    assert installed.is_dir() and not installed.is_symlink(), installed
    rows = []
    with tarfile.open(archive) as tar:
        for m in tar.getmembers():
            if m.isfile():
                rel = m.name.removeprefix("package/")
                data = tar.extractfile(m).read()
                assert (installed / rel).read_bytes() == data, rel
                rows.append(
                    dict(
                        file=rel,
                        bytes=len(data),
                        sha256=hashlib.sha256(data).hexdigest(),
                    )
                )
    return rows


def verify_products(work, out):
    app = work / "PermissionsConsumer"
    mapdata = json.loads((out / "consumer.bundle.map").read_text())
    matches = [
        dict(source=s, sha256=hashlib.sha256(c.encode()).hexdigest())
        for s, c in zip(mapdata["sources"], mapdata["sourcesContent"])
        if "/@foundation/permissions/" in s or "/foundation-permissions/" in s
    ]
    expected = sha(app / "node_modules/@foundation/permissions/dist/index.js")
    assert len(matches) == 1 and matches[0]["sha256"] == expected
    assert matches[0]["source"].endswith("/dist/index.js")
    assert not any("/src/" in x["source"] for x in matches)
    product = out / "permissions-consumer-unsigned.hap"
    original_inputs = json.loads((out / "execution-inputs.json").read_text())
    for row in original_inputs["files"]:
        if row["path"] != str(Path(__file__)):
            assert sha(row["path"]) == row["sha256"], row["path"]
    quarantine = json.loads((out / "source-quarantine.json").read_text())
    assert all(not Path(row["original"]).exists() for row in quarantine["paths"])
    save(
        out / "verification.json",
        dict(
            status="PASS_PHYSICAL_NPM_HAR_BINARY_CONSUMER_HAP",
            appId="org.foundation.permissionsconsumer",
            generator="0.1.0-next.4",
            nativeAdapterOnly=True,
            implementationCopied=False,
            sourceQuarantined=True,
            foundationDependencySymlinks=False,
            permissionMap=matches,
            packageDistSHA256=expected,
            hap=dict(
                file=product.name, bytes=product.stat().st_size, sha256=sha(product)
            ),
            bundleSHA256=sha(
                app / "harmony/entry/src/main/resources/rawfile/bundle.harmony.js"
            ),
            verifierSourceSHA256=sha(__file__),
            buildDriverSourceSHA256=original_inputs["files"][0]["sha256"],
            priorCheckerFailurePreserved=(out / "failure.json").exists(),
            devices=False,
            signed=False,
            work=str(work),
            scope="Build and source/resolve evidence, not OS runtime/default UI execution.",
        ),
    )


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--packages", type=Path, required=True)
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--verify-only", action="store_true")
    a = p.parse_args()
    work, out = a.work.resolve(), a.out.resolve()
    if a.verify_only:
        assert work.is_dir() and out.is_dir()
        verify_products(work, out)
        return
    assert not work.exists() and not out.exists()
    assert not work.is_relative_to(ROOT)
    work.mkdir(parents=True)
    out.mkdir(parents=True)
    commands = []
    nodeenv = dict(os.environ, PATH=str(NODE.parent) + ":" + os.environ["PATH"])
    nativeenv = dict(
        os.environ,
        DEVECO_SDK_HOME=str(DE / "sdk"),
        JAVA_HOME=str(DE / "jbr/Contents/Home"),
        NODE_HOME=str(DE / "tools/node"),
        RNOH_C_API_ARCH="1",
    )
    nativeenv["PATH"] = (
        nativeenv["JAVA_HOME"]
        + "/bin:"
        + nativeenv["NODE_HOME"]
        + "/bin:"
        + str(DE / "tools/ohpm/bin")
        + ":"
        + nativeenv["PATH"]
    )

    def run(name, args, cwd, env=nodeenv, timeout=360):
        row = dict(
            name=name, argv=list(map(str, args)), cwd=str(cwd), startedAt=time.time()
        )
        commands.append(row)
        save(out / "commands.json", commands)
        result = subprocess.run(
            row["argv"],
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        write(out / (name + ".log"), result.stdout + "\nSTDERR:\n" + result.stderr)
        row.update(exitCode=result.returncode, seconds=time.time() - row["startedAt"])
        save(out / "commands.json", commands)
        if result.returncode:
            raise RuntimeError(name + " failed: " + str(result.returncode))
        return result.stdout

    def ohread(file, cwd):
        text = subprocess.check_output(
            [
                str(NODE),
                "-e",
                "process.stdout.write(JSON.stringify(require('json5').parse(require('fs').readFileSync(process.argv[1],'utf8'))))",
                str(file),
            ],
            cwd=cwd,
            env=nodeenv,
            text=True,
        )
        return json.loads(text)

    try:
        rows = json.loads(a.packages.read_text())
        names = [
            "native-consumer",
            "connectivity",
            "native-lifecycle",
            "native-permissions",
            "permissions",
            "core",
        ]
        archives = {
            name: Path(
                next(x["path"] for x in rows if x["name"] == "@foundation/" + name)
            )
            for name in names
        }
        rnoh_source = (
            ROOT
            / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
        )
        save(
            out / "execution-inputs.json",
            dict(
                files=[
                    dict(path=str(f), sha256=sha(f), bytes=f.stat().st_size)
                    for f in [
                        Path(__file__),
                        a.packages,
                        *archives.values(),
                        rnoh_source,
                    ]
                ],
                dependencyMode="physical npm install; shared normal caches; no scope/dependency symlinks",
                devices=False,
            ),
        )
        inputs = work / "inputs"
        inputs.mkdir()
        rnoh = inputs / "react_native_openharmony.har"
        shutil.copyfile(rnoh_source, rnoh)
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
        )
        npm = work / "libraries"
        npm.mkdir()
        save(
            npm / "package.json",
            dict(
                name="permissions-native-har-inputs",
                private=True,
                dependencies={
                    "@foundation/" + n: "file:" + str(archives[n])
                    for n in ["connectivity", "native-lifecycle", "native-permissions"]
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
        )
        installed = {
            n: npm / "node_modules/@foundation" / n
            for n in ["connectivity", "native-lifecycle", "native-permissions"]
        }
        save(
            out / "installed-library-bytes.json",
            {n: members(archives[n], dest) for n, dest in installed.items()},
        )
        project = work / "har-project"
        project.mkdir()
        deps = {
            "@rnoh/react-native-openharmony": "file:" + str(rnoh),
            **{
                "@foundation/" + n: "file:" + str(dest / "harmony")
                for n, dest in installed.items()
            },
        }
        save(
            project / "oh-package.json5",
            dict(
                name="permissions-har-builder",
                version="0.0.0",
                modelVersion="5.0.0",
                license="UNLICENSED",
                dependencies=deps,
                overrides={
                    "@rnoh/react-native-openharmony": deps[
                        "@rnoh/react-native-openharmony"
                    ],
                    "@foundation/native-lifecycle": deps[
                        "@foundation/native-lifecycle"
                    ],
                },
            ),
        )
        module_names = {
            "connectivity": "foundation_connectivity",
            "native-lifecycle": "foundation_native_lifecycle",
            "native-permissions": "foundation_native_permissions",
        }
        save(
            project / "build-profile.json5",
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
                modules=[
                    dict(
                        name=module_names[n],
                        srcPath=str(dest / "harmony"),
                        targets=[dict(name="default", applyToProducts=["default"])],
                    )
                    for n, dest in installed.items()
                ],
            ),
        )
        save(
            project / "hvigor/hvigor-config.json5",
            dict(modelVersion="5.0.0", dependencies={}),
        )
        write(
            project / "hvigorfile.ts",
            "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
        )
        save(
            project / "AppScope/app.json5",
            dict(
                app=dict(
                    bundleName="org.foundation.permissionsharbuilder",
                    vendor="consumer",
                    versionCode=1,
                    versionName="0.0.0",
                    icon="$media:app_icon",
                    label="$string:app_name",
                )
            ),
        )
        save(
            project / "AppScope/resources/base/element/string.json",
            dict(string=[dict(name="app_name", value="Permissions HAR builder")]),
        )
        write(
            project / "AppScope/resources/base/media/app_icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
        )
        run("ohpm-builder", [DE / "tools/ohpm/bin/ohpm", "install"], project, nativeenv)
        hars = {}
        for n, dest in installed.items():
            run(
                "build-" + n,
                [
                    DE / "tools/node/bin/node",
                    DE / "tools/hvigor/bin/hvigorw.js",
                    "--mode",
                    "module",
                    "-p",
                    "product=default",
                    "-p",
                    "module=" + module_names[n] + "@default",
                    "-p",
                    "buildMode=release",
                    "assembleHar",
                    "--no-daemon",
                ],
                project,
                nativeenv,
            )
            product = (
                dest
                / "harmony/build/default/outputs/default"
                / (module_names[n] + ".har")
            )
            hars[n] = inputs / (n + ".har")
            shutil.copyfile(product, hars[n])
            shutil.copyfile(product, out / (n + "-from-installed-npm.har"))
        app = work / "PermissionsConsumer"
        run(
            "generate",
            [
                NODE,
                tool / "node_modules/.bin/foundation-native-consumer",
                "--destination",
                app,
                "--name",
                "PermissionsConsumer",
                "--application-id",
                "org.foundation.permissionsconsumer",
                "--package",
                archives["connectivity"],
                "--platforms",
                "harmony",
                "--rnoh-har",
                rnoh,
                "--connectivity-har",
                hars["connectivity"],
                "--lifecycle-har",
                hars["native-lifecycle"],
            ],
            tool,
        )
        native_files = [
            "entry/src/main/ets/PackageProvider.ets",
            "entry/src/main/cpp/PackageProvider.cpp",
            "entry/src/main/cpp/CMakeLists.txt",
            "oh-package.json5",
        ]
        before = {f: (app / "harmony" / f).read_text() for f in native_files}
        manifest = json.loads((app / "package.json").read_text())
        manifest["dependencies"].update(
            {
                "@foundation/" + n: "file:" + str(archives[n])
                for n in names
                if n != "native-consumer"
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
        )
        save(
            out / "consumer-installed-bytes.json",
            {
                n: members(archives[n], app / "node_modules/@foundation" / n)
                for n in names
                if n != "native-consumer"
            },
        )
        save(
            out / "consumer-npm-lock.json",
            json.loads((app / "package-lock.json").read_text()),
        )
        oh = ohread(app / "harmony/oh-package.json5", app)
        oh["dependencies"]["@foundation/native-permissions"] = "file:" + str(
            hars["native-permissions"]
        )
        oh["overrides"]["@foundation/native-lifecycle"] = "file:" + str(
            hars["native-lifecycle"]
        )
        save(app / "harmony/oh-package.json5", oh)
        file = app / "harmony/entry/src/main/ets/PackageProvider.ets"
        text = file.read_text()
        text = (
            "import { FoundationPermissionsPackage, FoundationPermissionsConfiguration, PermissionCameraAvailability } from '@foundation/native-permissions';\n"
            + text
        )
        text = text.replace(
            "  return [",
            "  FoundationPermissionsConfiguration.configure(PermissionCameraAvailability.UNAVAILABLE);\n  return [",
            1,
        ).replace(
            "new FoundationConnectivityPackage(ctx)",
            "new FoundationPermissionsPackage(ctx),new FoundationConnectivityPackage(ctx)",
        )
        write(file, text)
        file = app / "harmony/entry/src/main/cpp/PackageProvider.cpp"
        text = '#include "FoundationPermissionsPackage.h"\n' + file.read_text()
        text = text.replace(
            "return {",
            "return {std::make_shared<foundation::permissions::PermissionsPackage>(ctx),",
            1,
        )
        write(file, text)
        file = app / "harmony/entry/src/main/cpp/CMakeLists.txt"
        write(
            file,
            file.read_text()
            + '\ntarget_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-permissions/src/main/cpp")\n',
        )
        save(
            out / "thin-host-native-adapter.json",
            dict(
                generatorVersion="0.1.0-next.4",
                generatorNativeUnmodified=False,
                reason="CLI4 has no Permissions option; exactly public package/delegate registration, include path, binary dependency and native UNAVAILABLE initialization added. No implementation copy.",
                files=[
                    dict(
                        file=f,
                        beforeSHA256=hashlib.sha256(before[f].encode()).hexdigest(),
                        beforeUtf8=before[f],
                        afterSHA256=sha(app / "harmony" / f),
                        afterUtf8=(app / "harmony" / f).read_text(),
                    )
                    for f in native_files
                ],
            ),
        )
        # Both producer and app installed source directories are physically absent
        # before OHPM install / native consumer compile. No workspace fallback.
        quarantined = []
        for base, label in [(npm, "builder"), (app, "consumer")]:
            for n in installed:
                source = base / "node_modules/@foundation" / n / "harmony"
                target = work / ("quarantined-" + label + "-" + n)
                source.rename(target)
                quarantined.append(
                    dict(
                        original=str(source),
                        quarantine=str(target),
                        originalAbsent=not source.exists(),
                    )
                )
        save(out / "source-quarantine.json", dict(paths=quarantined, sourceLinks=False))
        run(
            "ohpm-consumer",
            [DE / "tools/ohpm/bin/ohpm", "install"],
            app / "harmony",
            nativeenv,
        )
        binaries = {}
        for n, binary in hars.items():
            target = (app / "harmony/oh_modules/@foundation" / n).resolve()
            binaries[n] = dict(
                binarySHA256=sha(binary),
                resolved=str(target),
                installedMembers=members(binary, target),
                manifest=(target / "oh-package.json5").read_text(),
                developmentLock=(target / "oh-package-lock.json5").read_text(),
            )
        save(
            out / "binary-ohpm-inputs.json",
            dict(
                capabilities=binaries,
                rootManifest=(app / "harmony/oh-package.json5").read_text(),
                rootLock=(app / "harmony/oh-package-lock.json5").read_text(),
                entryLock=(
                    (app / "harmony/entry/oh-package-lock.json5").read_text()
                    if (app / "harmony/entry/oh-package-lock.json5").exists()
                    else None
                ),
            ),
        )
        write(
            app / "PermissionsApp.tsx",
            (
                "import React,{useEffect,useState} from 'react';import {NativeModules,Text} from 'react-native';import "
                "{PermissionProvider} from '@foundation/permissions';export default function App(){const [status,"
                "setStatus]=useState('pending');useEffect(()=>{const provider=new "
                'PermissionProvider(NativeModules.FoundationPermissions);'
                'provider.getStatus().then(value=>setStatus(JSON.stringify(value)),error=>setStatus(String(error)));return '
                '()=>provider.dispose();},[]);return <Text>{status}</Text>;}\n'
            ),
        )
        original_entry = (app / "index.js").read_text()
        write(
            app / "index.js",
            original_entry.replace("'./App'", "'./PermissionsApp'").replace(
                '"./App"', '"./PermissionsApp"'
            ),
        )
        assert "PermissionsApp" in (app / "index.js").read_text()
        save(
            out / "test-only-js-entry.json",
            dict(
                originalIndex=original_entry,
                index=(app / "index.js").read_text(),
                component=(app / "PermissionsApp.tsx").read_text(),
                scope="Default availability status only; no automatic permission/settings UI. No device execution yet.",
            ),
        )
        write(
            app / "metro.acceptance.cjs",
            "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
        )
        raw = app / "harmony/entry/src/main/resources/rawfile"
        run(
            "metro",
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
                out / "consumer.bundle.map",
                "--assets-dest",
                raw / "assets",
            ],
            app,
        )
        run(
            "hap",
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
            nativeenv,
        )
        product = (
            app
            / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
        )
        shutil.copyfile(product, out / "permissions-consumer-unsigned.hap")
        for f in [
            "oh-package.json5",
            "oh-package-lock.json5",
            "entry/oh-package.json5",
            "entry/oh-package-lock.json5",
        ]:
            if (app / "harmony" / f).exists():
                write(
                    out / ("consumer-" + f.replace("/", "-") + ".log"),
                    (app / "harmony" / f).read_text(),
                )
        verify_products(work, out)
        save(
            work / "prepared.json",
            dict(
                out=str(out),
                app=str(app),
                archives={n: str(f) for n, f in archives.items()},
            ),
        )
    except Exception as error:
        save(
            out / "failure.json",
            dict(error=repr(error), work=str(work), commands=commands),
        )
        raise


if __name__ == "__main__":
    main()
