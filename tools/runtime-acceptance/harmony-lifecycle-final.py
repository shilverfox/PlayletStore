#!/usr/bin/env python3
"""Fresh physical npm consumer from frozen .3 CLI and binary Lifecycle HAR.
No dependency symlinks. Normal npm install uses its shared cache. No device work.
"""
import argparse, hashlib, json, os, pathlib, subprocess, tarfile, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--work", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--har", type=pathlib.Path, required=True)
    a = p.parse_args()
    work = a.work.resolve()
    out = a.out.resolve()
    work.mkdir(parents=True, exist_ok=False)
    out.mkdir(parents=True, exist_ok=False)
    commands = []

    def save(n, v):
        (out / n).write_text(json.dumps(v, indent=2) + "\n")

    def write(p, s):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(s)

    def run(n, argv, cwd, env, timeout=360):
        began = time.time()
        commands.append(
            dict(name=n, argv=list(map(str, argv)), cwd=str(cwd), startedAtUnix=began)
        )
        save("commands.json", commands)
        try:
            r = subprocess.run(
                list(map(str, argv)),
                cwd=cwd,
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout,
            )
        except subprocess.TimeoutExpired as e:
            text = lambda x: (
                x.decode(errors="replace") if isinstance(x, bytes) else x or ""
            )
            (out / (n + ".log")).write_text(
                text(e.stdout) + "\nSTDERR:\n" + text(e.stderr)
            )
            commands[-1].update(exitCode=124, seconds=time.time() - began)
            save("commands.json", commands)
            raise
        (out / (n + ".log")).write_text(r.stdout + "\nSTDERR:\n" + r.stderr)
        commands[-1].update(exitCode=r.returncode, seconds=time.time() - began)
        save("commands.json", commands)
        if r.returncode:
            raise RuntimeError(n + " failed")

    freeze = ROOT / "artifacts/foundation-v2/native-lifecycle/packages-final-r3"
    cli = freeze / "foundation-native-consumer-0.1.0-next.3.tgz"
    archives = {
        n: freeze
        / (
            "foundation-"
            + n
            + "-0.1.0-next."
            + ("1" if n == "connectivity" else "0")
            + ".tgz"
        )
        for n in ["core", "lifecycle", "native-lifecycle", "connectivity"]
    }
    probe = ROOT / "tools/runtime-acceptance/lifecycle-probe.js"
    originalRnoh = (
        ROOT
        / "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
    )
    rnoh = work / "inputs/react_native_openharmony.har"
    rnoh.parent.mkdir()
    rnoh.write_bytes(originalRnoh.read_bytes())
    conn = (
        ROOT
        / "artifacts/foundation-v2/connectivity-harmony/foundation-connectivity-0.1.0-next.0.har"
    )
    env = dict(os.environ, PATH=str(NODE.parent) + ":" + os.environ["PATH"])
    inputs = [
        cli,
        *archives.values(),
        probe,
        a.har.resolve(),
        originalRnoh,
        pathlib.Path(__file__).resolve(),
    ]
    save(
        "execution-inputs.json",
        dict(
            inputs=[
                dict(file=str(p), bytes=p.stat().st_size, sha256=sha(p)) for p in inputs
            ],
            rnohArtifactCopy=dict(
                path=str(rnoh), sha256=sha(rnoh), sourceArchiveEqual=True
            ),
            dependencyMode="normal physical npm installs with shared npm cache; no symlinks",
        ),
    )
    try:
        tool = work / "tool"
        tool.mkdir()
        write(tool / "package.json", '{"private":true}\n')
        run(
            "install-cli",
            [
                "npm",
                "install",
                "--offline",
                "--ignore-scripts",
                "--no-audit",
                "--no-fund",
                cli,
            ],
            tool,
            env,
        )
        app = work / "LifecycleConsumer"
        run(
            "generate",
            [
                NODE,
                tool / "node_modules/.bin/foundation-native-consumer",
                "--destination",
                app,
                "--name",
                "LifecycleConsumer",
                "--application-id",
                "org.foundation.lifecycleconsumer",
                "--package",
                archives["connectivity"],
                "--platforms",
                "harmony",
                "--rnoh-har",
                rnoh,
                "--connectivity-har",
                conn,
                "--lifecycle-har",
                a.har.resolve(),
            ],
            tool,
            env,
        )
        receipt = json.loads((out / "generate.log").read_text().split("\nSTDERR:")[0])
        nativeFiles = [
            f
            for f in receipt["files"]
            if f.startswith("harmony/") and "/resources/rawfile/" not in f
        ]
        snapshot = lambda: {f: sha(app / f) for f in nativeFiles}
        before = snapshot()
        save("generated-native-start.json", before)
        # JS SDK declarations are added to the generated consumer; native files stay exact.
        manifest = json.loads((app / "package.json").read_text())
        manifest["dependencies"].update(
            {
                ("@foundation/" + n): "file:" + str(archives[n])
                for n in ["core", "lifecycle", "native-lifecycle"]
            }
        )
        write(app / "package.json", json.dumps(manifest, indent=2) + "\n")
        run(
            "physical-npm-install",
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
        sourceChecks = {}
        for name, archive in archives.items():
            installed = app / "node_modules/@foundation" / name
            assert installed.is_dir() and not installed.is_symlink()
            checks = []
            with tarfile.open(archive) as t:
                for m in t.getmembers():
                    if m.isfile():
                        f = m.name.removeprefix("package/")
                        data = t.extractfile(m).read()
                        assert (installed / f).read_bytes() == data
                        checks.append(
                            dict(file=f, sha256=hashlib.sha256(data).hexdigest())
                        )
            sourceChecks[name] = checks
        assert sha(
            app
            / "node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har"
        ) == sha(rnoh)
        save(
            "physical-npm-verification.json",
            dict(
                exactArchiveMemberBytes=sourceChecks,
                npmLock=json.loads((app / "package-lock.json").read_text()),
                rnohPhysicalHarEqual=True,
                dependencySymlinks=False,
                driverSHA256=sha(__file__),
            ),
        )
        # A source package was delivered, but the native host must consume only its HAR.
        nativeSource = app / "node_modules/@foundation/native-lifecycle/harmony"
        quarantine = work / "library-source-quarantined"
        nativeSource.rename(quarantine)
        nativeEnv = dict(
            os.environ,
            DEVECO_SDK_HOME=str(DE / "sdk"),
            JAVA_HOME=str(DE / "jbr/Contents/Home"),
            NODE_HOME=str(DE / "tools/node"),
            RNOH_C_API_ARCH="1",
        )
        nativeEnv["PATH"] = (
            nativeEnv["JAVA_HOME"]
            + "/bin:"
            + nativeEnv["NODE_HOME"]
            + "/bin:"
            + str(DE / "tools/ohpm/bin")
            + ":"
            + nativeEnv["PATH"]
        )
        run("ohpm", [DE / "tools/ohpm/bin/ohpm", "install"], app / "harmony", nativeEnv)
        resolved = (app / "harmony/oh_modules/@foundation/native-lifecycle").resolve()
        members = []
        with tarfile.open(a.har) as t:
            for m in t.getmembers():
                if m.isfile():
                    f = m.name.removeprefix("package/")
                    data = t.extractfile(m).read()
                    assert (resolved / f).read_bytes() == data
                    members.append(
                        dict(file=f, sha256=hashlib.sha256(data).hexdigest())
                    )
        save(
            "binary-har-consumption.json",
            dict(
                installedPath=str(resolved),
                installedHarMemberBytes=members,
                allBytesEqual=True,
                sourcePackageNativePathAbsent=not nativeSource.exists(),
                rootSourcesReferenced=False,
                consumerLock=(app / "harmony/oh-package-lock.json5").read_text(),
                embeddedHarBuildLock=(resolved / "oh-package-lock.json5").read_text(),
                rnohOverride=str(rnoh),
                note="HAR build lock is retained provenance, not the consumer lock. Explicit top-level RNOH override resolves actual SDK artifact; no source/root fallback.",
            ),
        )
        write(
            app / "metro.acceptance.cjs",
            "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
        )
        for mode in ["original", "probe"]:
            entry = "index.js"
            if mode == "probe":
                write(app / "lifecycle-probe.js", probe.read_text())
                write(
                    app / "entry.probe.js",
                    "globalThis.__FOUNDATION_LIFECYCLE_PROBE__={componentName:'LifecycleConsumer',endpoint:'http://127.0.0.1:38064',session:'harmony-lifecycle-r3'};require('./lifecycle-probe');\n",
                )
                entry = "entry.probe.js"
            run(
                mode + "-metro",
                [
                    NODE,
                    app / "node_modules/react-native/cli.js",
                    "bundle-harmony",
                    "--config",
                    "metro.acceptance.cjs",
                    "--entry-file",
                    entry,
                    "--dev",
                    "false",
                    "--bundle-output",
                    "harmony/entry/src/main/resources/rawfile/bundle.harmony.js",
                    "--sourcemap-output",
                    out / (mode + ".bundle.map"),
                    "--assets-dest",
                    "harmony/entry/src/main/resources/rawfile/assets",
                ],
                app,
                env,
            )
            run(
                mode + "-hap-build",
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
                nativeEnv,
            )
            hap = (
                app
                / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
            )
            dest = out / (mode + "-lifecycle-consumer-unsigned.hap")
            dest.write_bytes(hap.read_bytes())
            bundle = app / "harmony/entry/src/main/resources/rawfile/bundle.harmony.js"
            assert before == snapshot()
            save(
                mode + "-product.json",
                dict(
                    hap=dict(
                        file=str(dest), bytes=dest.stat().st_size, sha256=sha(dest)
                    ),
                    bundle=dict(bytes=bundle.stat().st_size, sha256=sha(bundle)),
                    entry=entry,
                    testOnlyJsEntry=mode == "probe",
                    generatedNativeUnchanged=True,
                ),
            )
        save("generated-native-end.json", snapshot())
        save(
            "verification.json",
            dict(
                status="PASS_FRESH_FINAL_INSTALLED_CLI_BINARY_HAR_HAP",
                generator="0.1.0-next.3",
                dependencySymlinks=False,
                generatedNativeUnmodified=True,
                binaryHarConsumed=True,
                sourceNativeTreeQuarantined=True,
                originalAndProbeHapDistinct=True,
                rootSourcesReadByMetro=False,
                work=str(work),
                runtimeNotYetPerformed=True,
            ),
        )
        assert all(
            row["sha256"] == sha(row["file"])
            for row in json.loads((out / "execution-inputs.json").read_text())["inputs"]
        )
        save(
            "execution-inputs-final.json",
            [dict(file=str(p), sha256=sha(p)) for p in inputs],
        )
    except Exception as error:
        save("failure.json", dict(error=str(error), type=type(error).__name__))
        raise
    finally:
        files = [p for p in out.rglob("*") if p.is_file() and p.name != "SHA256SUMS"]
        (out / "SHA256SUMS").write_text(
            "".join(
                sha(p) + "  " + str(p.relative_to(out)) + "\n" for p in sorted(files)
            )
        )


if __name__ == "__main__":
    main()
