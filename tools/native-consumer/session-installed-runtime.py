#!/usr/bin/env python3
"""Build a physical installed Session testhost; OS execution is a separate step.
No Store/key/ledger implementation is copied, and old applications are untouched.
"""
import argparse, base64, datetime, hashlib, json, os, shutil, subprocess, tempfile, tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = Path(__file__).with_name("session-runtime-fixture")
APP = "org.example.sessionruntimeconsumer"
NAME = "NativeSessionRuntime"


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def members(archive, installed):
    assert installed.is_dir() and not installed.is_symlink()
    result = []
    with tarfile.open(archive) as tf:
        for m in tf.getmembers():
            if not m.isfile():
                continue
            rel = Path(m.name).relative_to("package")
            assert ".." not in rel.parts
            file = installed / rel
            data = tf.extractfile(m).read()
            assert (
                file.is_file() and not file.is_symlink() and file.read_bytes() == data
            ), str(file)
            result.append(
                {
                    "path": str(rel),
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "bytes": len(data),
                }
            )
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--ledger", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--probe", type=Path)
    p.add_argument("--previous-build-report", type=Path)
    a = p.parse_args()
    out = a.output.resolve()
    assert any(
        out.is_relative_to(ROOT / base)
        for base in [
            "artifacts/foundation-v2/testing-20261025-mobile",
            "artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration",
        ]
    )
    out.mkdir(parents=True, exist_ok=False)
    work = Path(tempfile.mkdtemp(prefix="foundation-session-runtime-")).resolve()
    env = dict(os.environ)
    node = shutil.which("node")
    assert subprocess.check_output([node, "--version"], text=True).startswith("v24.")
    assert Path(env["JAVA_HOME"], "bin/java").is_file()
    env.setdefault("ANDROID_HOME", str(Path.home() / "Library/Android/sdk"))
    report = {
        "status": "RUNNING",
        "workspace": str(work),
        "appId": APP,
        "componentName": NAME,
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "commands": [],
        "sourceInputs": {
            str(f.relative_to(ROOT)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [Path(__file__), *FIXTURE.iterdir()]
            if f.is_file()
        },
    }

    def persist():
        save(out / "verification.json", report)

    def run(label, argv, cwd, timeout=1800):
        log = out / (label + ".log")
        assert not log.exists()
        with log.open("w") as stream:
            r = subprocess.run(
                list(map(str, argv)),
                cwd=cwd,
                env=env,
                stdout=stream,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, argv)),
                "cwd": str(cwd),
                "exitCode": r.returncode,
                "log": str(log.relative_to(ROOT)),
                "sha256": sha(log),
            }
        )
        persist()
        if r.returncode:
            raise RuntimeError(label + " failed")
        return log.read_text()

    try:
        rows = json.loads(a.ledger.read_text())
        assert len(rows) == 41 and len({r["name"] for r in rows}) == 41
        archives = {r["name"]: Path(r["path"]).resolve() for r in rows}
        for r in rows:
            path = archives[r["name"]]
            assert path.is_file() and not path.is_symlink()
            data = path.read_bytes()
            assert (
                len(data) == r["bytes"]
                and "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
                == r["integrity"]
            )
        report["ledger"] = {
            "path": str(a.ledger.resolve()),
            "sha256": sha(a.ledger),
            "archives": [
                {
                    "name": r["name"],
                    "version": r["version"],
                    "sha256": sha(archives[r["name"]]),
                    "integrity": r["integrity"],
                }
                for r in rows
            ],
        }
        persist()
        cli = work / "cli"
        cli.mkdir()
        save(
            cli / "package.json",
            {
                "private": True,
                "dependencies": {
                    "@foundation/native-consumer": "file:"
                    + str(archives["@foundation/native-consumer"])
                },
            },
        )
        run(
            "cli-npm-install",
            ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"],
            cli,
        )
        app = work / NAME
        run(
            "installed-cli-generate",
            [
                node,
                cli / "node_modules/.bin/foundation-native-consumer",
                "--destination",
                app,
                "--name",
                NAME,
                "--application-id",
                APP,
                "--base",
                "foundation",
                "--foundation-packages-dir",
                next(iter(archives.values())).parent,
                "--platforms",
                "android,ios",
            ],
            cli,
        )
        report["generatedSource"] = {
            str(f.relative_to(app)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in app.rglob("*")
            if f.is_file()
        }
        meta = json.loads((app / "package.json").read_text())
        meta["dependencies"].update(
            {name: "file:" + str(path) for name, path in archives.items()}
        )
        save(app / "package.json", meta)
        run(
            "consumer-npm-install",
            ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"],
            app,
        )
        lock = json.loads((app / "package-lock.json").read_text())
        report["installed"] = {}
        for r in rows:
            name = r["name"]
            assert (
                lock["packages"]["node_modules/" + name]["integrity"] == r["integrity"]
            )
            report["installed"][name] = {
                "version": json.loads(
                    (app / "node_modules" / name / "package.json").read_text()
                )["version"],
                "root": str(app / "node_modules" / name),
                "files": members(archives[name], app / "node_modules" / name),
            }
        save(out / "consumer-lock.json", lock)
        persist()
        config = json.loads(
            run(
                "actual-cli-config",
                [node, app / "node_modules/react-native/cli.js", "config"],
                app,
            )
        )
        save(out / "rn-cli-config.json", config)
        assert (
            config["dependencies"]["@foundation/native-session"]["platforms"]["android"]
            is None
        )
        settings = app / "android/settings.gradle"
        gradle = app / "android/app/build.gradle"
        assert "include ':foundation-native-session'" in settings.read_text()
        source = app / "android/app/src/main/java" / APP.replace(".", "/")
        shutil.copy2(FIXTURE / "SessionRuntimeHost.kt", source)
        main = source / "MainApplication.kt"
        text = main.read_text()
        marker = "      add(FoundationFilesPackage())"
        assert text.count(marker) == 1
        text = text.replace(
            marker,
            marker
            + "\n      removeAll {it is org.foundation.image.FoundationImagePackage}\n      add(org.foundation.image.FoundationImagePackage(org.foundation.image.ImageHostConfiguration(org.foundation.image.ExistingSessionInstallationProvider)))\n      add(SessionRuntimePackage())",
        )
        main.write_text(text)
        probe = a.probe.resolve() if a.probe else FIXTURE / "session-probe.js"
        assert probe in [
            FIXTURE / "session-probe.js",
            FIXTURE / "auth-restoration-probe.js",
        ]
        shutil.copy2(probe, app / "index.js")
        report["hostSource"] = {
            str(f.relative_to(app)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [
                settings,
                gradle,
                main,
                source / "SessionRuntimeHost.kt",
                app / "index.js",
                app / "react-native.config.cjs",
            ]
        }
        persist()
        gradles = list(
            (Path.home() / ".gradle/wrapper/dists/gradle-9.0.0-bin").glob(
                "*/gradle-9.0.0/bin/gradle"
            )
        )
        assert len(gradles) == 1
        run(
            "android-session-aar-apk-build",
            [
                gradles[0],
                "--console=plain",
                ":foundation-native-session:assembleRelease",
                ":app:assembleDebug",
            ],
            app / "android",
        )
        apk = app / "android/app/build/outputs/apk/debug/app-debug.apk"
        dest = out / "session-runtime-debug.apk"
        shutil.copy2(apk, dest)
        report["products"] = {
            "android": {
                "path": str(dest.relative_to(ROOT)),
                "sha256": sha(dest),
                "bytes": dest.stat().st_size,
            }
        }
        analyzer = Path(env["ANDROID_HOME"]) / "cmdline-tools/latest/bin/apkanalyzer"
        assert (
            run(
                "android-app-id", [analyzer, "manifest", "application-id", apk], app
            ).strip()
            == APP
        )
        classes = run(
            "android-class-definitions",
            [analyzer, "dex", "packages", "--defined-only", apk],
            app,
        )
        for cls in [
            "org.foundation.session.FoundationSessionModule",
            "org.foundation.session.FoundationSessionPackage",
            "org.foundation.session.FoundationSessionStore",
        ]:
            assert (
                sum(
                    line.split()[-1] == cls
                    for line in classes.splitlines()
                    if line.strip()
                )
                == 1
            ), cls
        for r in rows:
            members(archives[r["name"]], app / "node_modules" / r["name"])
        if a.previous_build_report:
            previous = json.loads(a.previous_build_report.read_text())
            assert (
                previous["appId"] == APP
                and previous["status"] == "PASSED_ANDROID_INSTALLED_BUILD_NOT_OS"
            )
            old = ROOT / previous["products"]["android"]["path"]
            assert sha(old) == previous["products"]["android"]["sha256"]
            report["nativeFixtureDiagnosticUpgrade"] = {
                "previousApkSHA256": sha(old),
                "scope": "Only testhost native boolean authorization bridge and test JS; same published Session implementation and fixed native policy",
            }
            report["previousBuildReport"] = {
                "path": str(a.previous_build_report),
                "sha256": sha(a.previous_build_report),
            }
        report["status"] = "PASSED_ANDROID_INSTALLED_BUILD_NOT_OS"
        report["scope"] = [
            "NativeSession real installed .1 library; CLI8 Foundation profile canonical native Gradle configuration/unique registration unchanged",
            "Test-only ModuleStorage real lock/no-follow inventory adapter rejects nonempty trees; no Session Store implementation copied",
            "Test JS probe replaces generated UI; synthetic credentials are not business authentication",
            "No device operation from builder",
        ]
        persist()
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        persist()
        raise
    finally:
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        report["cleanup"] = {
            "workspaceRetainedForRuntime": str(work),
            "sharedCachesRetained": True,
            "devicesStarted": False,
        }
        persist()


if __name__ == "__main__":
    main()
