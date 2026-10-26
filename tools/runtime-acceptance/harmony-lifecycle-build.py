#!/usr/bin/env python3
"""Build an external Lifecycle HAR from the exact final npm archive; shared SDK/cache only."""
import argparse, hashlib, json, os, pathlib, subprocess, tarfile, tempfile, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
CONTENTS = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE24 = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"
)


def digest(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--work", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    a = p.parse_args()
    work = a.work.resolve()
    out = a.out.resolve()
    work.mkdir(parents=True, exist_ok=False)
    out.mkdir(parents=True, exist_ok=False)
    commands = []

    def save(n, v):
        (out / n).write_text(json.dumps(v, indent=2) + "\n")

    def run(n, argv, cwd, env=None):
        start = time.time()
        r = subprocess.run(
            list(map(str, argv)), cwd=cwd, env=env, capture_output=True, text=True
        )
        (out / (n + ".log")).write_text(r.stdout + "\nSTDERR:\n" + r.stderr)
        commands.append(
            dict(
                name=n,
                argv=list(map(str, argv)),
                cwd=str(cwd),
                exitCode=r.returncode,
                seconds=time.time() - start,
            )
        )
        save("commands.json", commands)
        if r.returncode:
            raise RuntimeError(n + " failed")

    def write(p, s):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(s)

    def jsonfile(p, v):
        write(p, json.dumps(v, indent=2) + "\n")

    frozen = ROOT / "artifacts/foundation-v2/native-lifecycle/packages-final"
    archives = [
        frozen / ("foundation-" + name + "-0.1.0-next.0.tgz")
        for name in ["native-lifecycle", "lifecycle", "core"]
    ]
    env = dict(os.environ, PATH=str(NODE24) + ":" + os.environ["PATH"])
    npm = work / "npm"
    npm.mkdir()
    jsonfile(
        npm / "package.json",
        dict(name="outside-harmony-lifecycle", version="0.0.0", private=True),
    )
    save(
        "execution-inputs.json",
        dict(
            driver=dict(
                file=str(pathlib.Path(__file__).resolve()), sha256=digest(__file__)
            ),
            archives=[
                dict(file=str(f), bytes=f.stat().st_size, sha256=digest(f))
                for f in archives
            ],
            work=str(work),
            rootSourceUsed=False,
        ),
    )
    run(
        "npm-install",
        [
            "npm",
            "install",
            "--offline",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            *archives,
        ],
        npm,
        env,
    )
    installed = npm / "node_modules/@foundation/native-lifecycle"
    assert not installed.is_symlink()
    checks = []
    with tarfile.open(archives[0]) as t:
        for m in t.getmembers():
            if m.isfile():
                rel = m.name.removeprefix("package/")
                b = t.extractfile(m).read()
                assert (installed / rel).read_bytes() == b
                checks.append(dict(file=rel, sha256=hashlib.sha256(b).hexdigest()))
    project = work / "har-project"
    project.mkdir()
    rnoh = (
        ROOT
        / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
    )
    jsonfile(
        project / "oh-package.json5",
        dict(
            name="external-lifecycle-builder",
            version="0.0.0",
            modelVersion="5.0.0",
            license="UNLICENSED",
            dependencies={"@rnoh/react-native-openharmony": "file:" + str(rnoh)},
            overrides={"@rnoh/react-native-openharmony": "file:" + str(rnoh)},
        ),
    )
    jsonfile(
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
                    name="foundation_native_lifecycle",
                    srcPath="../npm/node_modules/@foundation/native-lifecycle/harmony",
                    targets=[dict(name="default", applyToProducts=["default"])],
                )
            ],
        ),
    )
    jsonfile(
        project / "hvigor/hvigor-config.json5",
        dict(modelVersion="5.0.0", dependencies={}),
    )
    write(
        project / "hvigorfile.ts",
        "export { appTasks } from '@ohos/hvigor-ohos-plugin';\n",
    )
    jsonfile(
        project / "AppScope/app.json5",
        dict(
            app=dict(
                bundleName="org.foundation.lifecycleharbuilder",
                vendor="consumer",
                versionCode=1,
                versionName="0.0.0",
                icon="$media:app_icon",
                label="$string:app_name",
            )
        ),
    )
    jsonfile(
        project / "AppScope/resources/base/element/string.json",
        dict(string=[dict(name="app_name", value="Lifecycle HAR builder")]),
    )
    write(
        project / "AppScope/resources/base/media/app_icon.svg",
        '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#345678"/></svg>',
    )
    env = dict(
        os.environ,
        DEVECO_SDK_HOME=str(CONTENTS / "sdk"),
        JAVA_HOME=str(CONTENTS / "jbr/Contents/Home"),
        NODE_HOME=str(CONTENTS / "tools/node"),
        RNOH_C_API_ARCH="1",
    )
    env["PATH"] = (
        env["JAVA_HOME"]
        + "/bin:"
        + env["NODE_HOME"]
        + "/bin:"
        + str(CONTENTS / "tools/ohpm/bin")
        + ":"
        + env["PATH"]
    )
    run("ohpm-har", [CONTENTS / "tools/ohpm/bin/ohpm", "install"], project, env)
    run(
        "har-build",
        [
            CONTENTS / "tools/node/bin/node",
            CONTENTS / "tools/hvigor/bin/hvigorw.js",
            "--mode",
            "module",
            "-p",
            "product=default",
            "-p",
            "module=foundation_native_lifecycle@default",
            "-p",
            "buildMode=release",
            "assembleHar",
            "--no-daemon",
        ],
        project,
        env,
    )
    har = (
        installed
        / "harmony/build/default/outputs/default/foundation_native_lifecycle.har"
    )
    product = out / "foundation-native-lifecycle-from-final-npm.har"
    product.write_bytes(har.read_bytes())
    save(
        "verification.json",
        dict(
            status="PASS_ACTUAL_INSTALLED_FINAL_NPM_TO_HAR",
            installedDirectory=str(installed),
            sourceLink=False,
            installedArchiveMembers=checks,
            npmLock=json.loads((npm / "package-lock.json").read_text()),
            har=dict(
                file=str(product), bytes=product.stat().st_size, sha256=digest(product)
            ),
            rnohHar=dict(file=str(rnoh), sha256=digest(rnoh)),
            rootSourceUsed=False,
            cleanupPendingBinaryConsumer=True,
        ),
    )
    if (
        digest(__file__)
        != json.loads((out / "execution-inputs.json").read_text())["driver"]["sha256"]
    ):
        raise RuntimeError("Driver changed during build")
    files = [f for f in out.rglob("*") if f.is_file() and f.name != "SHA256SUMS"]
    (out / "SHA256SUMS").write_text(
        "".join(
            digest(f) + "  " + str(f.relative_to(out)) + "\n" for f in sorted(files)
        )
    )


if __name__ == "__main__":
    main()
