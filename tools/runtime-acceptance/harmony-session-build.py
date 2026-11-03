#!/usr/bin/env python3
"""Test-only physical npm -> official static HAR -> generated CLI HAP -> probe HAP.
Does not install on a device or change the main workspace/SDK caches.
"""
import argparse, base64, hashlib, json, os, pathlib, shutil, subprocess, tarfile, tempfile, time, zipfile
from harmony_image_observer import pattern_png, require_image_app_id

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    str(
        pathlib.Path.home()
        / ".local/share/foundation/toolchains/node-v24.19.0/bin/node"
    )
)
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def save(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(x, indent=2) + "\n")


def write(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(x)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--ledger", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--work", type=pathlib.Path)
    p.add_argument(
        "--phase", choices=["prepare", "refresh", "probe"], default="prepare"
    )
    p.add_argument("--application-id", default="org.foundation.sessionprobea20261025")
    p.add_argument(
        "--image-probe",
        action="store_true",
        help="Isolated controlled Image RN system probe, never Production",
    )
    a = p.parse_args()
    if a.image_probe and a.phase != "probe":
        p.error(
            "--image-probe is restricted to --phase probe after normal prepare/refresh"
        )
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    work = (
        a.work.resolve()
        if a.work
        else pathlib.Path(
            tempfile.mkdtemp(prefix="foundation-harmony-session-")
        ).resolve()
    )
    assert not work.is_relative_to(ROOT)
    work.mkdir(exist_ok=True)
    save(out / "workspace.json", dict(path=str(work)))
    env = dict(os.environ, PATH=str(NODE.parent) + ":" + os.environ["PATH"])
    native = dict(
        os.environ,
        DEVECO_SDK_HOME=str(DE / "sdk"),
        JAVA_HOME=str(DE / "jbr/Contents/Home"),
        NODE_HOME=str(DE / "tools/node"),
        RNOH_C_API_ARCH="1",
    )
    native["PATH"] = (
        native["JAVA_HOME"]
        + "/bin:"
        + native["NODE_HOME"]
        + "/bin:"
        + str(DE / "tools/ohpm/bin")
        + ":"
        + native["PATH"]
    )
    commands = []

    def run(name, cmd, cwd, environ=env, timeout=900):
        row = dict(
            name=name, argv=list(map(str, cmd)), cwd=str(cwd), startedAtUnix=time.time()
        )
        commands.append(row)
        save(out / ("commands-" + a.phase + ".json"), commands)
        with (out / (name + ".log")).open("w") as log:
            r = subprocess.run(
                row["argv"],
                cwd=cwd,
                env=environ,
                stdout=log,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        row.update(exitCode=r.returncode, seconds=time.time() - row["startedAtUnix"])
        save(out / ("commands-" + a.phase + ".json"), commands)
        if r.returncode:
            raise RuntimeError(name + " exit " + str(r.returncode))

    def read5(path):
        return json.loads(
            subprocess.check_output(
                [
                    NODE,
                    "-e",
                    "process.stdout.write(JSON.stringify(require('json5').parse(require('fs').readFileSync(process.argv[1],'utf8'))))",
                    path,
                ],
                cwd=ROOT,
                env=env,
            )
        )

    def members(archive, installed):
        rows = []
        with tarfile.open(archive) as t:
            for m in t.getmembers():
                if not m.isfile():
                    continue
                rel = m.name.removeprefix("package/")
                b = t.extractfile(m).read()
                assert (installed / rel).read_bytes() == b, rel
                rows.append(
                    dict(file=rel, sha256=hashlib.sha256(b).hexdigest(), bytes=len(b))
                )
        return rows

    def bundle(app, batch):
        raw = app / "harmony/entry/src/main/resources/rawfile"
        run(
            batch + "-metro",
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
                out / (batch + ".map"),
                "--assets-dest",
                raw / "assets",
            ],
            app,
        )

    def hap(app, batch):
        h = app / "harmony"
        run(
            batch + "-hap",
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
            h,
            native,
        )
        product = h / "entry/build/default/outputs/default/entry-default-unsigned.hap"
        shutil.copyfile(product, out / (batch + ".hap"))
        with zipfile.ZipFile(product) as z:
            assert (
                z.read("resources/rawfile/bundle.harmony.js")
                == (
                    h / "entry/src/main/resources/rawfile/bundle.harmony.js"
                ).read_bytes()
            )
            module = json.loads(z.read("module.json"))
        save(
            out / (batch + "-product.json"),
            dict(
                hap=str(out / (batch + ".hap")),
                sha256=sha(product),
                bundleSHA256=sha(
                    h / "entry/src/main/resources/rawfile/bundle.harmony.js"
                ),
                module=module,
            ),
        )

    try:
        if a.phase == "prepare":
            ledger = json.loads(a.ledger.read_text())
            archives = {x["name"]: pathlib.Path(x["path"]) for x in ledger}
            cliVersion = next(
                x["version"]
                for x in ledger
                if x["name"] == "@foundation/native-consumer"
            )
            cliLabel = "original-cli" + cliVersion.rsplit(".", 1)[-1]
            selected = [
                "boot",
                "session",
                "http",
                "security",
                "files",
                "image",
                "storage",
            ]
            tool = work / "tool"
            tool.mkdir()
            save(
                tool / "package.json",
                dict(
                    private=True,
                    type="module",
                    dependencies={
                        name: "file:" + str(archives[name])
                        for name in [
                            "@foundation/native-consumer",
                            "@foundation/federation-build",
                            "@foundation/core",
                            "@foundation/module-contracts",
                        ]
                    },
                ),
            )
            run(
                "cli-npm",
                [
                    "npm",
                    "install",
                    "--offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                tool,
            )
            source = work / "library-source"
            source.mkdir()
            deps = {
                n: "file:" + str(f)
                for n, f in archives.items()
                if n.startswith("@foundation/native-")
                and n.removeprefix("@foundation/native-") in selected
            }
            deps.update(
                react="19.2.3", **{"react-native": "0.84.1", "@types/react": "19.2.3"}
            )
            save(source / "package.json", dict(private=True, dependencies=deps))
            run(
                "library-physical-npm",
                [
                    "npm",
                    "install",
                    "--prefer-offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                source,
            )
            installed = {}
            inputs = work / "inputs"
            inputs.mkdir()
            rnoh = (
                ROOT
                / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
            )
            shutil.copyfile(rnoh, inputs / "rnoh.har")
            for n in selected:
                name = "@foundation/native-" + n
                target = source / "node_modules" / name
                assert target.is_dir() and not target.is_symlink()
                installed[name] = dict(
                    archive=str(archives[name]),
                    archiveSHA256=sha(archives[name]),
                    members=members(archives[name], target),
                    realpath=str(target.resolve()),
                )
            save(out / "installed-npm-members.json", installed)
            shutil.copyfile(
                source / "package-lock.json", out / "library-package-lock.json"
            )
            builder = work / "builder"
            builder.mkdir()
            harNames = ["files", "security", "boot", "session", "http", "image"]
            ohdeps = {
                "@rnoh/react-native-openharmony": "file:" + str(inputs / "rnoh.har")
            }
            ohdeps.update(
                {
                    "@foundation/native-"
                    + n: "file:"
                    + str(
                        source
                        / "node_modules/@foundation"
                        / ("native-" + n)
                        / "harmony"
                    )
                    for n in harNames
                }
            )
            save(
                builder / "oh-package.json5",
                dict(
                    name="session-source-builder",
                    version="0.0.0",
                    modelVersion="5.0.0",
                    license="UNLICENSED",
                    dependencies=ohdeps,
                    overrides=ohdeps,
                ),
            )
            save(
                builder / "build-profile.json5",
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
                            name="foundation_native_" + n,
                            srcPath=str(
                                source
                                / "node_modules/@foundation"
                                / ("native-" + n)
                                / "harmony"
                            ),
                            targets=[dict(name="default", applyToProducts=["default"])],
                        )
                        for n in harNames
                    ],
                ),
            )
            save(
                builder / "hvigor/hvigor-config.json5",
                dict(modelVersion="5.0.0", dependencies={}),
            )
            write(
                builder / "hvigorfile.ts",
                "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
            )
            save(
                builder / "AppScope/app.json5",
                dict(
                    app=dict(
                        bundleName="org.foundation.sessionharbuilder",
                        vendor="consumer",
                        versionCode=1,
                        versionName="0.0.0",
                        icon="$media:app_icon",
                        label="$string:app_name",
                    )
                ),
            )
            save(
                builder / "AppScope/resources/base/element/string.json",
                dict(string=[dict(name="app_name", value="Session HAR builder")]),
            )
            write(
                builder / "AppScope/resources/base/media/app_icon.svg",
                '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
            )
            run(
                "builder-ohpm", [DE / "tools/ohpm/bin/ohpm", "install"], builder, native
            )
            for n in harNames:
                run(
                    "har-" + n,
                    [
                        DE / "tools/node/bin/node",
                        DE / "tools/hvigor/bin/hvigorw.js",
                        "--mode",
                        "module",
                        "-p",
                        "product=default",
                        "-p",
                        "module=foundation_native_" + n + "@default",
                        "-p",
                        "buildMode=release",
                        "assembleHar",
                        "--no-daemon",
                    ],
                    builder,
                    native,
                )
                f = (
                    source
                    / "node_modules/@foundation"
                    / ("native-" + n)
                    / "harmony/build/default/outputs/default"
                    / ("foundation_native_" + n + ".har")
                )
                shutil.copyfile(f, inputs / (n + ".har"))
                shutil.copyfile(f, out / (n + ".har"))
            save(
                out / "fixed-hars.json",
                [
                    dict(
                        name=n,
                        sha256=sha(inputs / (n + ".har")),
                        path=str(inputs / (n + ".har")),
                    )
                    for n in ["rnoh", *harNames]
                ],
            )
            app = work / "HarmonySessionProbe"
            args = [
                NODE,
                tool / "node_modules/.bin/foundation-native-consumer",
                "--base",
                "foundation",
                "--foundation-packages-dir",
                next(iter(archives.values())).parent,
                "--destination",
                app,
                "--name",
                "HarmonySessionProbe",
                "--application-id",
                a.application_id,
                "--platforms",
                "harmony",
            ]
            for n in ["rnoh", "boot", "session", "http", "security", "files"]:
                args += ["--" + n + "-har", inputs / (n + ".har")]
            run("cli-generate", args, tool)
            save(
                out / "generated-native.json",
                [
                    dict(
                        path=str(f.relative_to(app)),
                        utf8Source=f.read_text(),
                        sha256=sha(f),
                    )
                    for f in (app / "harmony").rglob("*")
                    if f.is_file()
                ],
            )
            run(
                "app-npm",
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
            write(
                app / "metro.acceptance.cjs",
                "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
            )
            bundle(app, cliLabel)
            run(
                "app-ohpm",
                [DE / "tools/ohpm/bin/ohpm", "install"],
                app / "harmony",
                native,
            )
            hap(app, cliLabel)
            save(
                work / "prepared.json",
                dict(
                    app=str(app),
                    inputs=str(inputs),
                    appId=a.application_id,
                    run="harmony-session-" + str(int(time.time())),
                ),
            )
            save(
                out / "prepare-verification.json",
                dict(
                    status="PASS_ACTUAL_GENERATED_NATIVE_COMPILE",
                    cliVersion=cliVersion,
                    testProbeAdded=False,
                    npmPhysical=True,
                    staticSourceHAR=True,
                    devices=False,
                ),
            )
        elif a.phase == "refresh":
            prepared = json.loads((work / "prepared.json").read_text())
            app = pathlib.Path(prepared["app"])
            inputs = pathlib.Path(prepared["inputs"])
            ledger = json.loads(a.ledger.read_text())
            archives = {x["name"]: pathlib.Path(x["path"]) for x in ledger}
            tool = work / "tool"
            save(
                tool / "package.json",
                dict(
                    private=True,
                    type="module",
                    dependencies={
                        name: "file:" + str(archives[name])
                        for name in [
                            "@foundation/native-consumer",
                            "@foundation/federation-build",
                            "@foundation/core",
                            "@foundation/module-contracts",
                        ]
                    },
                ),
            )
            run(
                "cli8-physical-npm",
                [
                    "npm",
                    "install",
                    "--offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                tool,
            )
            source = work / "library-source"
            package = json.loads((source / "package.json").read_text())
            package["dependencies"]["@foundation/native-session"] = "file:" + str(
                archives["@foundation/native-session"]
            )
            save(source / "package.json", package)
            run(
                "final-session-physical-npm",
                [
                    "npm",
                    "install",
                    "--offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                source,
            )
            save(
                out / "final-session-installed-members.json",
                members(
                    archives["@foundation/native-session"],
                    source / "node_modules/@foundation/native-session",
                ),
            )
            builder = work / "builder"
            run(
                "final-builder-ohpm",
                [DE / "tools/ohpm/bin/ohpm", "install"],
                builder,
                native,
            )
            run(
                "final-session-har",
                [
                    DE / "tools/node/bin/node",
                    DE / "tools/hvigor/bin/hvigorw.js",
                    "--mode",
                    "module",
                    "-p",
                    "product=default",
                    "-p",
                    "module=foundation_native_session@default",
                    "-p",
                    "buildMode=release",
                    "assembleHar",
                    "--no-daemon",
                ],
                builder,
                native,
            )
            shutil.copyfile(
                source
                / "node_modules/@foundation/native-session/harmony/build/default/outputs/default/foundation_native_session.har",
                inputs / "session.har",
            )
            generated = work / "FreshCLI8Generated"
            args = [
                NODE,
                tool / "node_modules/.bin/foundation-native-consumer",
                "--base",
                "foundation",
                "--foundation-packages-dir",
                next(iter(archives.values())).parent,
                "--destination",
                generated,
                "--name",
                "HarmonySessionProbe",
                "--application-id",
                a.application_id,
                "--platforms",
                "harmony",
            ]
            for n in ["rnoh", "boot", "session", "http", "security", "files"]:
                args += ["--" + n + "-har", inputs / (n + ".har")]
            run("cli8-generate", args, tool)
            # Reuse only this owned consumer's existing official build cache. Native authored
            # sources are replaced by the exact actual installed CLI output, no probe adapter.
            for folder in ["harmony/entry/src/main/ets", "harmony/entry/src/main/cpp"]:
                shutil.rmtree(app / folder)
            for f in generated.rglob("*"):
                if f.is_file():
                    target = app / f.relative_to(generated)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(f, target)
            rows = [
                dict(
                    path=str(f.relative_to(generated)),
                    utf8Source=f.read_text(),
                    sha256=sha(f),
                )
                for f in generated.rglob("*")
                if f.is_file()
            ]
            assert all(sha(app / row["path"]) == row["sha256"] for row in rows)
            save(out / "generated-cli8-native.json", rows)
            run(
                "cli8-consumer-physical-npm",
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
            write(
                app / "metro.acceptance.cjs",
                "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
            )
            bundle(app, "original-cli8")
            run(
                "cli8-app-ohpm",
                [DE / "tools/ohpm/bin/ohpm", "install"],
                app / "harmony",
                native,
            )
            hap(app, "original-cli8")
            for n in ["boot", "session", "http", "security", "files", "image"]:
                shutil.copyfile(inputs / (n + ".har"), out / (n + ".har"))
            save(
                work / "prepared.json",
                dict(
                    app=str(app),
                    inputs=str(inputs),
                    appId=a.application_id,
                    run="harmony-session-" + str(int(time.time())),
                ),
            )
            save(
                out / "prepare-verification.json",
                dict(
                    status="PASS_ACTUAL_CLI8_GENERATED_NATIVE_COMPILE",
                    nativeFilesExactGenerated=True,
                    onlyOwnedOfficialCompileCacheReused=True,
                    sourceFallback=False,
                    testProbeAdded=False,
                    devices=False,
                ),
            )
        else:
            prepared = json.loads((work / "prepared.json").read_text())
            if a.image_probe:
                require_image_app_id(prepared["appId"])
            app = pathlib.Path(prepared["app"])
            inputs = pathlib.Path(prepared["inputs"])
            h = app / "harmony"
            oh = read5(h / "oh-package.json5")
            oh["dependencies"]["@foundation/native-image"] = "file:" + str(
                inputs / "image.har"
            )
            oh["overrides"]["@foundation/native-image"] = "file:" + str(
                inputs / "image.har"
            )
            save(h / "oh-package.json5", oh)
            # Test-only native registration adapters; all capability implementations are either
            # installed HAR sources or exact copied current production Debug host sources.
            root = h / "entry/src/main/ets/foundation"
            original = ROOT / "apps/harmony/harmony/entry/src/main/ets/foundation"
            rows = []
            for name in [
                "FoundationDebug.ets",
                "FoundationDebugIdentityStore.ets",
                "FoundationDebugIdentityFiles.ets",
                "FoundationDebugIdentityService.ets",
                "FoundationNetwork.ets",
                "InternalModuleRegistry.ets",
                "InternalBuild.ets",
                "HostSessionService.ets",
            ]:
                f = original / name
                write(root / name, f.read_text())
                rows.append(dict(file=name, sha256=sha(f), utf8Source=f.read_text()))
            save(out / "test-only-debug-host-source.json", rows)
            write(
                h / "entry/src/main/ets/ProbePackage.ets",
                (
                    "import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';\n"
                    "import { FoundationDebug } from './foundation/FoundationDebug';\n"
                    "export class ProbePackage extends RNOHPackage { override getUITurboModuleFactoryByNameMap():Map<string,"
                    "(ctx:UITurboModuleContext)=>UITurboModule|null>{return new Map<string,"
                    "(ctx:UITurboModuleContext)=>UITurboModule|null>().set('FoundationDebug',(ctx:UITurboModuleContext)=>new FoundationDebug(ctx));}}\n"
                ),
            )
            f = h / "entry/src/main/ets/PackageProvider.ets"
            write(
                f,
                "import { FoundationImagePackage } from '@foundation/native-image';\nimport { HostSessionImageIdentityAccess } from './foundation/HostSessionService';\nimport { ProbePackage } from './ProbePackage';\n"
                + f.read_text().replace(
                    "return [",
                    "return [new ProbePackage(context), new FoundationImagePackage(context, "
                    + (
                        "{ production: false, debug: true, internal: true }"
                        if a.image_probe
                        else "{ production: true, debug: false, internal: false }"
                    )
                    + ", new HostSessionImageIdentityAccess()),",
                    1,
                ),
            )
            names = [
                "getIdentityCapabilities",
                "prepareIdentity",
                "registerIdentitySession",
                "registerIdentityStage",
                "registerIdentityRepair",
                "registerIdentityHandoff",
                "consumeIdentityHandoff",
                "clearIdentityHandoff",
                "markIdentityExecuting",
                "beginIdentityCleanup",
                "completeIdentityCleanup",
            ]
            write(
                h / "entry/src/main/cpp/ProbePackage.h",
                """#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace probe {
class Module:public rnoh::ArkTSTurboModule {public:explicit Module(const rnoh::ArkTSTurboModule::Context c):ArkTSTurboModule(c,"FoundationDebug"){methodMap_={"""
                + ",".join("ARK_ASYNC_METHOD_METADATA(" + n + ",1)" for n in names)
                + """};}};
class Delegate:public rnoh::TurboModuleFactoryDelegate {public:SharedTurboModule createTurboModule(Context c,const std::string& n)const override {if(n=="FoundationDebug")return std::make_shared<Module>(c);return nullptr;}};
class Package:public rnoh::Package {public:explicit Package(rnoh::Package::Context c):rnoh::Package(c){} std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate()override{return std::make_unique<Delegate>();}};
}
""",
            )
            f = h / "entry/src/main/cpp/PackageProvider.cpp"
            write(
                f,
                '#include "FoundationImagePackage.h"\n#include "ProbePackage.h"\n'
                + f.read_text().replace(
                    "return {",
                    "return {std::make_shared<probe::Package>(context),std::make_shared<foundation::image::ImagePackage>(context),",
                    1,
                ),
            )
            f = h / "entry/src/main/cpp/CMakeLists.txt"
            write(
                f,
                f.read_text()
                + '\ntarget_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-image/src/main/cpp")\n',
            )
            package = json.loads((app / "package.json").read_text())
            archives = {x["name"]: x["path"] for x in json.loads(a.ledger.read_text())}
            package["dependencies"].update(
                {
                    name: "file:" + archives[name]
                    for name in [
                        "@foundation/image",
                        "@foundation/scoped-storage",
                        "@foundation/core",
                        "@foundation/network",
                        "@foundation/native-image",
                    ]
                }
            )
            package["dependencies"]["@tanstack/react-query"] = "5.85.3"
            package["devDependencies"][
                "@babel/plugin-transform-export-namespace-from"
            ] = "7.29.7"
            save(app / "package.json", package)
            run(
                "probe-npm",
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
            write(
                app / "babel.config.cjs",
                "module.exports={presets:['module:@react-native/babel-preset'],plugins:['@babel/plugin-transform-export-namespace-from']};\n",
            )
            shutil.copyfile(
                ROOT / "apps/harmony/NativeSessionHost.js", app / "NativeSessionHost.js"
            )
            shutil.copyfile(
                ROOT
                / (
                    "tools/runtime-acceptance/harmony-image-probe.js"
                    if a.image_probe
                    else "tools/runtime-acceptance/harmony-session-probe.js"
                ),
                app / "session-probe.js",
            )
            write(
                app / "index.js",
                (
                    "globalThis.__HARMONY_IMAGE_PROBE__="
                    if a.image_probe
                    else "globalThis.__HARMONY_SESSION_PROBE__="
                )
                + json.dumps(
                    dict(
                        componentName="HarmonySessionProbe",
                        endpoint="http://127.0.0.1:38089",
                        appId=prepared["appId"],
                        run=prepared["run"],
                        **(
                            dict(
                                fixtureAuthentication=True,
                                patternBase64=base64.b64encode(pattern_png()).decode(),
                            )
                            if a.image_probe
                            else {}
                        ),
                    )
                )
                + ";require('./session-probe');\n",
            )
            run("probe-ohpm", [DE / "tools/ohpm/bin/ohpm", "install"], h, native)
            bundle(app, "session-probe")
            hap(app, "session-probe")
            shutil.copyfile(app / "package-lock.json", out / "probe-package-lock.json")
            shutil.copyfile(h / "oh-package-lock.json5", out / "probe-oh-lock.json5")
            save(
                out / "probe-inputs.json",
                dict(
                    testOnly=True,
                    probeKind="controlled-image-system" if a.image_probe else "session",
                    imagePolicyInternal=a.image_probe,
                    configuration=json.loads(
                        (app / "index.js")
                        .read_text()
                        .split("=", 1)[1]
                        .split(";require", 1)[0]
                    ),
                    sourceFiles=[
                        dict(
                            path=str(f.relative_to(app)),
                            sha256=sha(f),
                            utf8Source=f.read_text(),
                        )
                        for f in (h / "entry/src/main").rglob("*")
                        if f.is_file() and f.suffix in [".ets", ".cpp", ".h", ".txt"]
                    ],
                    driverSHA256=sha(__file__),
                    probeSHA256=sha(app / "session-probe.js"),
                    hostCompositionSHA256=sha(app / "NativeSessionHost.js"),
                    nativeImplementationsFromStaticHAR=True,
                    debugImplementationExactMainProductionSource=True,
                ),
            )
            save(
                out / "probe-verification.json",
                dict(
                    status="PASS_TEST_ONLY_SESSION_IMAGE_DEBUG_PROBE_HAP",
                    devices=False,
                    probeSHA256=sha(app / "session-probe.js"),
                    hostCompositionSHA256=sha(app / "NativeSessionHost.js"),
                ),
            )
    except Exception as e:
        save(
            out / ("failure-" + a.phase + ".json"), dict(error=repr(e), work=str(work))
        )
        raise


if __name__ == "__main__":
    main()
