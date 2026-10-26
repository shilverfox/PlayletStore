"""Binary-HAR external fixture for the archived NativeAppStore package; no main/HAP runtime."""

import hashlib, json, pathlib, shutil, tarfile, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
APP = "org.example.appstoreconsumer"
NAME = "AppStoreConsumer"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def save(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(x, indent=2) + "\n")


def write(p, s):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s)


def compare(archive, installed, quarantine=None):
    assert installed.is_dir() and not installed.is_symlink()
    rows = []
    with tarfile.open(archive) as t:
        for m in t.getmembers():
            if not m.isfile():
                continue
            rel = m.name.removeprefix("package/")
            target = (
                quarantine / rel.removeprefix("harmony/")
                if quarantine and rel.startswith("harmony/")
                else installed / rel
            )
            data = t.extractfile(m).read()
            assert data == target.read_bytes(), rel
            rows.append(
                {
                    "path": rel,
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
    return rows


CATALOG = """class FixtureScope implements AppStoreScope {
  appId: string = 'external-appstore-fixture';
  binaryAppId: string = 'org.example.appstoreconsumer';
  environment: string = 'development';
  platform: string = 'harmony';
  channel: string = 'internal';
}
class FixtureTarget extends FixtureScope implements AppStoreTarget {
  targetId: string = 'approved-fixture';
  uri: string = 'https://example.invalid/app-store-fixture';
  distribution: string = 'internal';
}
class FixtureConfiguration implements TrustedAppStoreConfiguration {
  scope: AppStoreScope = new FixtureScope();
  targets: AppStoreTarget[] = [new FixtureTarget()];
}
"""


def build(work, out, archives, installed_cli, run, report, persist, henv, env, js):
    names = ["connectivity", "native-lifecycle", "native-app-store"]
    hw = work / "harmony-fixture"
    hw.mkdir()
    inputs = hw / "inputs"
    inputs.mkdir()
    rnoh_source = (
        ROOT
        / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
    )
    rnoh = inputs / "react_native_openharmony.har"
    shutil.copyfile(rnoh_source, rnoh)
    report["rnohHarInput"] = {"path": str(rnoh_source), "sha256": sha(rnoh_source)}
    persist()
    libraries = hw / "libraries"
    libraries.mkdir()
    save(
        libraries / "package.json",
        {
            "name": "appstore-har-inputs",
            "private": True,
            "dependencies": {
                "@foundation/" + n: "file:" + str(archives[n]) for n in names
            },
        },
    )
    run(
        "harmony-libraries-install",
        ["npm", "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
        libraries,
    )
    installed = {n: libraries / "node_modules/@foundation" / n for n in names}
    save(
        out / "harmony-library-installed-members.json",
        {n: compare(archives[n], dest) for n, dest in installed.items()},
    )
    project = hw / "har-project"
    project.mkdir()
    deps = {
        "@rnoh/react-native-openharmony": "file:" + str(rnoh),
        **{
            "@foundation/" + n: "file:" + str(dest / "harmony")
            for n, dest in installed.items()
        },
    }
    overrides = {
        k: deps[k]
        for k in ["@rnoh/react-native-openharmony", "@foundation/native-lifecycle"]
    }
    save(
        project / "oh-package.json5",
        {
            "name": "appstore-har-builder",
            "version": "0.0.0",
            "modelVersion": "5.0.0",
            "license": "UNLICENSED",
            "dependencies": deps,
            "overrides": overrides,
        },
    )
    modules = {n: "foundation_" + n.replace("-", "_") for n in names}
    save(
        project / "build-profile.json5",
        {
            "app": {
                "products": [
                    {
                        "name": "default",
                        "compatibleSdkVersion": "5.0.0(12)",
                        "targetSdkVersion": "6.1.1(24)",
                        "compileSdkVersion": "6.1.1(24)",
                        "runtimeOS": "HarmonyOS",
                        "buildOption": {"nativeCompiler": "BiSheng"},
                    }
                ],
                "buildModeSet": [{"name": "release"}],
                "signingConfigs": [],
            },
            "modules": [
                {
                    "name": modules[n],
                    "srcPath": str(dest / "harmony"),
                    "targets": [{"name": "default", "applyToProducts": ["default"]}],
                }
                for n, dest in installed.items()
            ],
        },
    )
    save(
        project / "hvigor/hvigor-config.json5",
        {"modelVersion": "5.0.0", "dependencies": {}},
    )
    write(
        project / "hvigorfile.ts",
        "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
    )
    save(
        project / "AppScope/app.json5",
        {
            "app": {
                "bundleName": "org.example.appstoreharbuilder",
                "vendor": "consumer",
                "versionCode": 1,
                "versionName": "0.0.0",
                "icon": "$media:app_icon",
                "label": "$string:app_name",
            }
        },
    )
    save(
        project / "AppScope/resources/base/element/string.json",
        {"string": [{"name": "app_name", "value": "AppStore HAR builder"}]},
    )
    write(
        project / "AppScope/resources/base/media/app_icon.svg",
        '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
    )
    run(
        "harmony-ohpm-builder", [DE / "tools/ohpm/bin/ohpm", "install"], project, e=henv
    )
    hars = {}
    for n, dest in installed.items():
        run(
            "harmony-build-" + n,
            [
                DE / "tools/node/bin/node",
                DE / "tools/hvigor/bin/hvigorw.js",
                "--mode",
                "module",
                "-p",
                "product=default",
                "-p",
                "module=" + modules[n] + "@default",
                "-p",
                "buildMode=release",
                "assembleHar",
                "--no-daemon",
            ],
            project,
            e=henv,
        )
        original = (
            dest / "harmony/build/default/outputs/default" / (modules[n] + ".har")
        )
        binary = inputs / (n + ".har")
        shutil.copyfile(original, binary)
        hars[n] = binary
        shutil.copyfile(binary, out / (n + "-installed-source.har"))
    app = hw / NAME
    run(
        "harmony-generate",
        [
            NODE,
            installed_cli,
            "--destination",
            app,
            "--name",
            NAME,
            "--application-id",
            APP,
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
        work,
    )
    native_files = [
        "oh-package.json5",
        "entry/src/main/ets/PackageProvider.ets",
        "entry/src/main/cpp/PackageProvider.cpp",
        "entry/src/main/cpp/CMakeLists.txt",
    ]
    before = {f: (app / "harmony" / f).read_text() for f in native_files}
    manifest = json.loads((app / "package.json").read_text())
    manifest["dependencies"].update(
        {"@foundation/" + n: "file:" + str(archives[n]) for n in names}
    )
    save(app / "package.json", manifest)
    run(
        "harmony-consumer-npm-install",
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
    report["installed"]["harmony"] = {
        n: {
            "path": str(app / "node_modules/@foundation" / n),
            "files": compare(archives[n], app / "node_modules/@foundation" / n),
        }
        for n in names
    }
    save(
        out / "harmony-consumer-npm-lock.json",
        json.loads((app / "package-lock.json").read_text()),
    )
    persist()
    text = run(
        "harmony-read-generated-oh-manifest",
        [
            NODE,
            "-e",
            "console.log(JSON.stringify(require('json5').parse(require('fs').readFileSync(process.argv[1],'utf8'))))",
            app / "harmony/oh-package.json5",
        ],
        app,
    )
    oh = json.loads(text)
    oh["dependencies"]["@foundation/native-app-store"] = "file:" + str(
        hars["native-app-store"]
    )
    oh["overrides"]["@foundation/native-lifecycle"] = "file:" + str(
        hars["native-lifecycle"]
    )
    save(app / "harmony/oh-package.json5", oh)
    provider = app / "harmony/entry/src/main/ets/PackageProvider.ets"
    text = (
        "import { FoundationAppStorePackage } from '@foundation/native-app-store';\n"
        + provider.read_text()
    )
    text = text.replace(
        "new FoundationConnectivityPackage(ctx)",
        "new FoundationAppStorePackage(ctx), new FoundationConnectivityPackage(ctx)",
    )
    write(provider, text)
    cpp = app / "harmony/entry/src/main/cpp/PackageProvider.cpp"
    text = '#include "FoundationAppStorePackage.h"\n' + cpp.read_text()
    text = text.replace(
        "return {",
        "return {std::make_shared<foundation::appstore::AppStorePackage>(ctx),",
        1,
    )
    write(cpp, text)
    cmake = app / "harmony/entry/src/main/cpp/CMakeLists.txt"
    write(
        cmake,
        cmake.read_text()
        + '\ntarget_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-app-store/src/main/cpp")\n',
    )
    report["adapters"]["harmony-default"] = {
        "cliVersion": "0.1.0-next.4",
        "cliHasAppStoreOption": False,
        "scope": "Only public package/delegate registration, binary HAR dependency, include directory. Default has no configure call. Existing generated canonical Lifecycle callbacks unchanged.",
        "files": [
            {
                "path": f,
                "beforeUtf8": before[f],
                "afterUtf8": (app / "harmony" / f).read_text(),
            }
            for f in native_files
        ],
    }
    persist()
    quarantine = {}
    proof = []
    for base, label in [(libraries, "builder"), (app, "consumer")]:
        for n in names:
            original = base / "node_modules/@foundation" / n / "harmony"
            dest = hw / ("quarantined-" + label + "-" + n)
            original.rename(dest)
            quarantine[(label, n)] = dest
            proof.append(
                {
                    "original": str(original),
                    "quarantine": str(dest),
                    "originalAbsentBeforeOhpmAndHap": not original.exists(),
                }
            )
    save(
        out / "harmony-source-quarantine.json",
        {
            "paths": proof,
            "scope": "Both actual installed producer and consumer Harmony source directories absent before binary OHPM and HAP compilation, no source fallback.",
        },
    )
    run(
        "harmony-ohpm-consumer",
        [DE / "tools/ohpm/bin/ohpm", "install"],
        app / "harmony",
        e=henv,
    )
    binaries = {}
    for n, binary in hars.items():
        dest = (app / "harmony/oh_modules/@foundation" / n).resolve()
        binaries[n] = {
            "binarySha256": sha(binary),
            "resolved": str(dest),
            "members": compare(binary, dest),
        }
    save(
        out / "harmony-binary-ohpm-inputs.json",
        {
            "capabilities": binaries,
            "manifestUtf8": (app / "harmony/oh-package.json5").read_text(),
            "lockUtf8": (app / "harmony/oh-package-lock.json5").read_text(),
        },
    )
    write(app / "index.js", js)
    write(
        app / "metro.acceptance.cjs",
        "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
    )
    raw = app / "harmony/entry/src/main/resources/rawfile"
    run(
        "harmony-bundle",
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
            out / "harmony-consumer.bundle.map",
            "--assets-dest",
            raw / "assets",
        ],
        app,
    )
    sm = json.loads((out / "harmony-consumer.bundle.map").read_text())
    assert not any(
        "apps/mobile/src/foundation" in s
        or "host-app-store" in s
        or "foundation-app-upgrade" in s
        for s in sm["sources"]
    )
    report["harmonyJs"] = {
        "entryUtf8": js,
        "entrySha256": sha(app / "index.js"),
        "bundleSha256": sha(raw / "bundle.harmony.js"),
        "mapSha256": sha(out / "harmony-consumer.bundle.map"),
        "scope": "Direct NativeModules only, no private Upgrade/Config SDK or implementation import.",
    }
    persist()
    for variant in ["default", "fixture"]:
        if variant == "fixture":
            default = provider.read_text()
            configured = default.replace(
                "FoundationAppStorePackage }",
                "FoundationAppStorePackage, FoundationAppStoreConfiguration, AppStoreScope, AppStoreTarget, TrustedAppStoreConfiguration }",
            )
            configured = configured.replace(
                "export function getRNOHPackages",
                CATALOG + "\nexport function getRNOHPackages",
            )
            configured = configured.replace(
                "  return [",
                "  FoundationAppStoreConfiguration.configure(new FixtureConfiguration());\n  return [",
                1,
            )
            write(provider, configured)
            report["adapters"]["harmony-fixture"] = {
                "scope": "Trusted compiled fixture uses concrete classes implementing public cross-HAR interfaces; no object-literal bypass. Configure before zero-arg package construction.",
                "beforeUtf8": default,
                "afterUtf8": configured,
            }
            persist()
        run(
            "harmony-" + variant + "-hap",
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
            e=henv,
            timeout=900,
        )
        product = (
            app
            / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
        )
        dest = out / ("harmony-" + variant + ".hap")
        shutil.copyfile(product, dest)
        with zipfile.ZipFile(dest) as z:
            module = json.loads(z.read("module.json"))
            assert module["app"]["bundleName"] == APP
            native = [x for x in z.namelist() if x.endswith("/librnoh_app.so")]
            assert native
            for i, n in enumerate(native):
                binary = hw / ("inspect-" + str(i) + ".so")
                binary.write_bytes(z.read(n))
                assert b"FoundationAppStore" in binary.read_bytes()
                run(
                    "harmony-" + variant + "-native-symbols-" + str(i),
                    [
                        DE / "sdk/default/openharmony/native/llvm/bin/llvm-nm",
                        "-D",
                        "--demangle",
                        binary,
                    ],
                    work,
                )
                binary.unlink()
        configs = []
        for f in [
            *list((app / "harmony").rglob("projectConfig.json")),
            *list((app / "harmony").rglob("project-config.json")),
        ]:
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
        assert configs, "Actual entry compiler projectConfig not found"
        f, c = configs[-1]
        roots = {
            k: v
            for k, v in c["pkgNameToPkgBriefInfo"].items()
            if k.startswith("@foundation/")
        }
        assert set(roots) == {"@foundation/" + n for n in names}
        assert sum(k == "@foundation/native-lifecycle" for k in roots) == 1
        for n in names:
            assert pathlib.Path(
                roots["@foundation/" + n]["pkgRoot"]
            ).resolve() == pathlib.Path(binaries[n]["resolved"])
        assert all(not pathlib.Path(x["original"]).exists() for x in proof)
        save(
            out / ("harmony-" + variant + "-compiler-roots.json"),
            {
                "projectConfigPath": str(f),
                "projectConfigSha256": sha(f),
                "canonicalLifecycleCount": 1,
                "foundationCompilerRoots": roots,
                "sourceQuarantineStillEffective": True,
                "cppHeaderActuallyConsumed": "Consumer PackageProvider.cpp includes installed OHPM AppStore header; actual complete HAP compile succeeded. Metadata presence does not alone claim OS behavior.",
            },
        )
        report["products"]["harmony-" + variant] = {
            "path": str(dest),
            "bytes": dest.stat().st_size,
            "sha256": sha(dest),
            "bundleSha256": sha(raw / "bundle.harmony.js"),
            "signed": False,
        }
        persist()
    for label, base in [("builder", libraries), ("consumer", app)]:
        for n in names:
            compare(
                archives[n],
                base / "node_modules/@foundation" / n,
                quarantine[(label, n)],
            )
    report["harmonyConsumer"] = str(app)
    report["harmonyCanonicalLifecycleCount"] = 1
    report["harmonyCppHeaderFullHapCompile"] = True
    persist()
    # Producer caches/workspace are unnecessary after binary consumer compile.
    removed = []
    for unused in [project, libraries, *[quarantine[("builder", n)] for n in names]]:
        shutil.rmtree(unused)
        removed.append({"path": str(unused), "removed": not unused.exists()})
    report["harmonyProducerCleanup"] = removed
    persist()
