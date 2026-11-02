#!/usr/bin/env python3
"""Test-only fixed-binary Boot HAR consumer and captured old-source comparator. No device."""
import argparse, hashlib, json, os, pathlib, shutil, subprocess, tarfile, tempfile, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def save(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(x, indent=2) + "\n")


def write(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(x)


def membercheck(archive, installed):
    rows = []
    with tarfile.open(archive) as t:
        for m in t.getmembers():
            if m.isfile():
                rel = m.name.removeprefix("package/")
                b = t.extractfile(m).read()
                assert (installed / rel).read_bytes() == b, rel
                rows.append(
                    dict(file=rel, bytes=len(b), sha256=hashlib.sha256(b).hexdigest())
                )
    return rows


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--work", type=pathlib.Path)
    p.add_argument("--phase", choices=["prepare", "products"], default="prepare")
    a = p.parse_args()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    work = (
        a.work.resolve()
        if a.work
        else pathlib.Path(
            tempfile.mkdtemp(prefix="foundation-boot-external-")
        ).resolve()
    )
    assert not work.is_relative_to(ROOT)
    work.mkdir(parents=True, exist_ok=True)
    save(out / "work.json", dict(path=str(work)))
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
    commands = []

    def run(name, args, cwd, env=nodeenv, timeout=540):
        row = dict(
            name=name,
            argv=list(map(str, args)),
            cwd=str(cwd),
            startedAtUnix=time.time(),
        )
        commands.append(row)
        save(out / ("commands-" + a.phase + ".json"), commands)
        with (out / (name + ".log")).open("w") as log:
            r = subprocess.run(
                row["argv"],
                cwd=cwd,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        row.update(exitCode=r.returncode, seconds=time.time() - row["startedAtUnix"])
        save(out / ("commands-" + a.phase + ".json"), commands)
        if r.returncode:
            raise RuntimeError(name + " exit " + str(r.returncode))

    def read5(p):
        return json.loads(
            subprocess.check_output(
                [
                    NODE,
                    "-e",
                    "process.stdout.write(JSON.stringify(require('json5').parse(require('fs').readFileSync(process.argv[1],'utf8'))))",
                    p,
                ],
                cwd=ROOT,
                env=nodeenv,
            )
        )

    hv = [
        DE / "tools/node/bin/node",
        DE / "tools/hvigor/bin/hvigorw.js",
        "--mode",
        "module",
        "-p",
        "product=default",
    ]
    try:
        if a.phase == "prepare":
            assert not (work / "inputs").exists()
            inputs = work / "inputs"
            inputs.mkdir()
            files = dict(
                boot=ROOT
                / "artifacts/foundation-v2/native-boot-library/harmony/build-r1/foundation-native-boot-default.har",
                files=ROOT
                / "artifacts/foundation-v2/native-files-harmony/foundation-native-files-0.1.0-next.0.har",
                connectivity=ROOT
                / "artifacts/foundation-v2/connectivity-harmony/foundation-connectivity-0.1.0-next.0.har",
                rnoh=ROOT
                / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
            )
            for n, f in files.items():
                shutil.copyfile(f, inputs / (n + ".har"))
            assert (
                sha(inputs / "boot.har")
                == "f1693efd92a6287a5f78d2db824abea444cbb559f5bead330951af9f5f61f458"
            )
            package = ROOT / "artifacts/foundation-v2/federation-delivery/packages-r3"
            archives = {
                n: next(package.glob("foundation-" + n + "-*.tgz"))
                for n in ["native-consumer", "connectivity"]
            }
            save(
                out / "execution-inputs.json",
                dict(
                    driver=dict(path=str(pathlib.Path(__file__)), sha256=sha(__file__)),
                    fixedInputs=[
                        dict(name=n, path=str(f), sha256=sha(f))
                        for n, f in files.items()
                    ],
                    archives=[
                        dict(name=n, path=str(f), sha256=sha(f))
                        for n, f in archives.items()
                    ],
                    proof="Fixed binary HAR closure. Not NativeBoot npm archive installation.",
                ),
            )
            # Build exact Security .3 in an owned temporary official project; no main project mutation.
            sec = work / "security-source"
            sec.mkdir()
            source = ROOT / "packages/foundation-native-security/harmony"
            rows = []
            for f in source.rglob("*"):
                rel = f.relative_to(source)
                if (
                    not f.is_file()
                    or any(x in rel.parts for x in ["build", "oh_modules", ".hvigor"])
                    or rel.as_posix() in ["BuildProfile.ets", "oh-package-lock.json5"]
                ):
                    continue
                dest = sec / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(f, dest)
                rows.append(
                    dict(file=str(rel), sha256=sha(f), utf8Source=f.read_text())
                )
            save(out / "security-source-inputs.json", rows)
            builder = work / "har-builder"
            builder.mkdir()
            deps = {
                "@rnoh/react-native-openharmony": "file:" + str(inputs / "rnoh.har"),
                "@foundation/native-files": "file:" + str(inputs / "files.har"),
                "@foundation/native-security": "file:" + str(sec),
            }
            save(
                builder / "oh-package.json5",
                dict(
                    name="boot-closure-builder",
                    version="0.0.0",
                    modelVersion="5.0.0",
                    license="UNLICENSED",
                    dependencies=deps,
                    overrides=deps,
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
                            name="foundation_native_security",
                            srcPath=str(sec),
                            targets=[dict(name="default", applyToProducts=["default"])],
                        )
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
                        bundleName="org.foundation.bootclosurebuilder",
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
                dict(string=[dict(name="app_name", value="Boot closure builder")]),
            )
            write(
                builder / "AppScope/resources/base/media/app_icon.svg",
                '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
            )
            run(
                "closure-ohpm",
                [DE / "tools/ohpm/bin/ohpm", "install"],
                builder,
                nativeenv,
            )
            run(
                "closure-security-har",
                hv
                + [
                    "-p",
                    "module=foundation_native_security@default",
                    "-p",
                    "buildMode=release",
                    "assembleHar",
                    "--no-daemon",
                ],
                builder,
                nativeenv,
            )
            shutil.copyfile(
                sec / "build/default/outputs/default/foundation_native_security.har",
                inputs / "security.har",
            )
            for n in ["boot", "security", "files", "connectivity", "rnoh"]:
                shutil.copyfile(inputs / (n + ".har"), out / (n + ".har"))
            tool = work / "tool"
            tool.mkdir()
            save(tool / "package.json", dict(private=True))
            run(
                "physical-cli-install",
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
            app = work / "BootConsumer"
            run(
                "generate",
                [
                    NODE,
                    tool / "node_modules/.bin/foundation-native-consumer",
                    "--destination",
                    app,
                    "--name",
                    "BootConsumer",
                    "--application-id",
                    "org.foundation.bootconsumeralpha",
                    "--package",
                    archives["connectivity"],
                    "--platforms",
                    "harmony",
                    "--rnoh-har",
                    inputs / "rnoh.har",
                    "--connectivity-har",
                    inputs / "connectivity.har",
                    "--security-har",
                    inputs / "security.har",
                    "--files-har",
                    inputs / "files.har",
                ],
                tool,
            )
            run(
                "physical-consumer-npm",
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
                out / "consumer-npm-lock.json",
                json.loads((app / "package-lock.json").read_text()),
            )
            h = app / "harmony"
            oh = read5(h / "oh-package.json5")
            oh["dependencies"]["@foundation/native-boot"] = "file:" + str(
                inputs / "boot.har"
            )
            oh["overrides"]["@foundation/native-security"] = "file:" + str(
                inputs / "security.har"
            )
            save(h / "oh-package.json5", oh)
            run("consumer-ohpm", [DE / "tools/ohpm/bin/ohpm", "install"], h, nativeenv)
            resolution = {}
            for n in ["boot", "security", "files"]:
                name = "native-" + n if n != "boot" else "native-boot"
                target = (h / "oh_modules/@foundation" / name).resolve()
                assert target.is_relative_to(h)
                resolution[n] = dict(
                    resolved=str(target),
                    members=membercheck(inputs / (n + ".har"), target),
                    manifest=read5(target / "oh-package.json5"),
                )
            save(
                out / "binary-resolution.json",
                dict(
                    packages=resolution,
                    rootManifest=oh,
                    rootLock=read5(h / "oh-package-lock.json5"),
                    entryLock=(
                        read5(h / "entry/oh-package-lock.json5")
                        if (h / "entry/oh-package-lock.json5").exists()
                        else None
                    ),
                    sourceLinks=False,
                    sourceFallback=False,
                ),
            )
            # Capture CLI generated native files before only-adapter changes.
            nativefiles = [
                "entry/src/main/ets/PackageProvider.ets",
                "entry/src/main/ets/entryability/EntryAbility.ets",
                "entry/src/main/cpp/PackageProvider.cpp",
                "entry/src/main/cpp/CMakeLists.txt",
            ]
            save(
                out / "generated-native.json",
                [
                    dict(file=f, utf8Source=(h / f).read_text(), sha256=sha(h / f))
                    for f in nativefiles
                ],
            )
            write(
                app / "metro.acceptance.cjs",
                "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
            )
            save(
                work / "prepared.json",
                dict(app=str(app), inputs=str(inputs), out=str(out)),
            )
            save(
                out / "prepare-verification.json",
                dict(
                    status="PASS_FIXED_BINARY_PHYSICAL_OHPM_INSTALL",
                    bootSHA256=sha(inputs / "boot.har"),
                    securityVersion=resolution["security"]["manifest"]["version"],
                    nativeBootNpmSourceInstall=False,
                    devices=False,
                ),
            )
        else:
            prepared = json.loads((work / "prepared.json").read_text())
            app = pathlib.Path(prepared["app"])
            inputs = pathlib.Path(prepared["inputs"])
            h = app / "harmony"
            generated = {
                x["file"]: x["utf8Source"]
                for x in json.loads((out / "generated-native.json").read_text())
            }
            baseline = json.loads(
                (
                    ROOT
                    / "artifacts/foundation-v2/native-boot-library/harmony/source-baseline-r1.json"
                ).read_text()
            )
            old = {
                pathlib.Path(x["path"]).name: x["utf8Source"]
                for x in baseline["sources"]
            }
            assert "FoundationBoot.ets" in old
            # Plain isolated diagnostics only: reads own sealed ledger, never exposes HUKS keys or edits history.
            diagnostic = (
                "import common from '@ohos.app.ability.common';\n"
                "import fs from '@ohos.file.fs';\n"
                "import util from '@ohos.util';\n"
                'export function recordLedger(context:common.UIAbilityContext):void {\n'
                "const path=context.filesDir+'/foundation-boot/ledger.json';\n"
                'try {const file=fs.openSync(path,fs.OpenMode.READ_ONLY|fs.OpenMode.NOFOLLOW);try{const st=fs.lstatSync(path);'
                "const b=new ArrayBuffer(st.size);fs.readSync(file.fd,b);console.info('BOOT_TEST_LEDGER "
                "'+JSON.stringify({filesDir:context.filesDir,record:new util.TextDecoder('utf-8',"
                "{fatal:true}).decodeWithStream(new Uint8Array(b))}));}finally{fs.closeSync(file);}}catch(e){console.info('BOOT_TEST_LEDGER_READ_ERROR');}\n"
                '}\n'
            )
            write(h / "entry/src/main/ets/BootTestLedger.ets", diagnostic)
            products = []
            for impl in ["old", "new"]:
                local = h / "entry/src/main/ets/legacy"
                if local.exists():
                    shutil.rmtree(local)
                if impl == "old":
                    # Both old core bodies are exact captured UTF8. Huks wrapper remains canonical public import.
                    write(local / "FoundationBoot.ets", old["FoundationBoot.ets"])
                    write(local / "BootPolicy.ets", old["BootPolicy.ets"])
                    write(
                        local / "HuksStateSeal.ets",
                        "export { HuksStateSeal } from '@foundation/native-security';\n",
                    )
                    write(
                        local / "HostSecurityErrorFactory.ets",
                        "export { defaultSecurityErrorFactory as hostSecurityErrorFactory } from '@foundation/native-security';\n",
                    )
                    package = (
                        (
                            ROOT
                            / "packages/foundation-native-boot/harmony/src/main/ets/FoundationBootPackage.ets"
                        )
                        .read_text()
                        .replace(
                            "from './FoundationBoot'", "from './legacy/FoundationBoot'"
                        )
                    )
                    write(h / "entry/src/main/ets/LegacyBootPackage.ets", package)
                    bootimport = (
                        "import { BootCoordinator } from '../legacy/FoundationBoot';\n"
                    )
                    packimport = (
                        "import { FoundationBootPackage } from './LegacyBootPackage';\n"
                    )
                else:
                    (h / "entry/src/main/ets/LegacyBootPackage.ets").unlink(
                        missing_ok=True
                    )
                    bootimport = (
                        "import { BootCoordinator } from '@foundation/native-boot';\n"
                    )
                    packimport = "import { FoundationBootPackage } from '@foundation/native-boot';\n"
                for identity, mode in [("alpha", "health"), ("beta", "cancel")]:
                    label = identity + "-" + impl
                    batch = out / label
                    batch.mkdir(exist_ok=False)
                    appscope = read5(h / "AppScope/app.json5")
                    appscope["app"].update(
                        bundleName="org.foundation.bootconsumer" + identity,
                        versionCode=1 if impl == "old" else 2,
                        versionName="1.0.0" if impl == "old" else "2.0.0",
                    )
                    save(h / "AppScope/app.json5", appscope)
                    write(
                        h / "entry/src/main/ets/entryability/EntryAbility.ets",
                        bootimport
                        + (
                            "import { RNAbility,RNOHCoreContext } from '@rnoh/react-native-openharmony';\n"
                            "import { recordLedger } from '../BootTestLedger';\n"
                            'export default class EntryAbility extends RNAbility {\n'
                            " protected override getPagePath():string{return 'pages/Index';}\n"
                            ' protected override async onPrepareRNInstance(ctx:RNOHCoreContext):Promise<void>{recordLedger(this.context);'
                            "const state=await BootCoordinator.begin(this.context);console.info('BOOT_TEST_BEGIN '+JSON.stringify(state));recordLedger(this.context);}\n"
                            '}\n'
                        ),
                    )
                    f = "entry/src/main/ets/PackageProvider.ets"
                    write(
                        h / f,
                        packimport
                        + generated[f].replace(
                            "return [", "return [new FoundationBootPackage(ctx),", 1
                        ),
                    )
                    f = "entry/src/main/cpp/PackageProvider.cpp"
                    write(
                        h / f,
                        '#include "FoundationBootPackage.h"\n'
                        + generated[f].replace(
                            "return {",
                            "return {std::make_shared<foundation::boot::BootPackage>(ctx),",
                            1,
                        ),
                    )
                    f = "entry/src/main/cpp/CMakeLists.txt"
                    write(
                        h / f,
                        generated[f]
                        + '\ntarget_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-boot/src/main/cpp")\n',
                    )
                    probe = ROOT / "tools/runtime-acceptance/harmony-boot-probe.js"
                    shutil.copyfile(probe, app / "boot-probe.js")
                    write(
                        app / "index.js",
                        "globalThis.__BOOT_TEST__="
                        + json.dumps(
                            dict(
                                component="BootConsumer",
                                endpoint="http://127.0.0.1:38085",
                                identity=identity,
                                implementation=impl,
                                journal=mode,
                            )
                        )
                        + ";require('./boot-probe');\n",
                    )
                    raw = h / "entry/src/main/resources/rawfile"
                    run(
                        label + "-metro",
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
                            batch / "bundle.map",
                            "--assets-dest",
                            raw / "assets",
                        ],
                        app,
                    )
                    save(
                        batch / "native-inputs.json",
                        dict(
                            implementation=impl,
                            files=[
                                dict(
                                    file=str(f.relative_to(h)),
                                    sha256=sha(f),
                                    utf8Source=f.read_text(),
                                )
                                for f in (h / "entry/src/main/ets").rglob("*.ets")
                            ],
                            testOnlyLedgerLogger=True,
                            oldCoreExact=impl == "old",
                            oldErrorAdapter="NativeSecurity default Error identity in isolated test host; wire messages/keys/domain/schema unchanged, not original host HTTP Error identity.",
                            bootHAR=sha(inputs / "boot.har"),
                            probeSHA256=sha(probe),
                            index=(app / "index.js").read_text(),
                        ),
                    )
                    run(
                        label + "-hap",
                        hv
                        + [
                            "-p",
                            "module=entry@default",
                            "-p",
                            "buildMode=release",
                            "assembleHap",
                            "--no-daemon",
                        ],
                        h,
                        nativeenv,
                    )
                    product = (
                        h
                        / "entry/build/default/outputs/default/entry-default-unsigned.hap"
                    )
                    shutil.copyfile(product, batch / "consumer.hap")
                    shutil.copyfile(raw / "bundle.harmony.js", batch / "bundle.js")
                    with zipfile.ZipFile(product) as z:
                        module = json.loads(z.read("module.json"))
                        assert (
                            z.read("resources/rawfile/bundle.harmony.js")
                            == (raw / "bundle.harmony.js").read_bytes()
                        )
                    row = dict(
                        label=label,
                        appId=appscope["app"]["bundleName"],
                        versionCode=appscope["app"]["versionCode"],
                        hap=str(batch / "consumer.hap"),
                        sha256=sha(batch / "consumer.hap"),
                        bundleSHA256=sha(batch / "bundle.js"),
                        implementation=impl,
                        mode=mode,
                        module=module,
                    )
                    products.append(row)
                    save(out / "products.json", products)
            save(
                out / "build-verification.json",
                dict(
                    status="PASS_TWO_IDENTITIES_OLD_AND_FIXED_HAR_HAPS",
                    products=products,
                    nativeBootNpmSourceInstall=False,
                    oldBootWholeUtf8Exact=True,
                    oldPolicyWholeUtf8Exact=True,
                    oldHostErrorFactoryDifferenceExplicit=True,
                    devices=False,
                ),
            )
    except Exception as e:
        save(
            out / ("failure-" + a.phase + ".json"), dict(error=repr(e), work=str(work))
        )
        raise


if __name__ == "__main__":
    main()
