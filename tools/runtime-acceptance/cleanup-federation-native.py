#!/usr/bin/env python3
"""Precisely retire this acceptance's receipt-owned temporary workspace after offline closure."""
import argparse, datetime, email.parser, email.policy, hashlib, json, os, pathlib, shutil, socket, subprocess, tarfile, tempfile


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def read(p):
    return json.loads(pathlib.Path(p).read_text())


def execute(a):
    base = pathlib.Path(a.evidence).resolve()
    destination = base / "cleanup-final-r1.json"
    assert not destination.exists()
    receipt = base / "native-qualified-r1.json"
    r = read(receipt)
    assert r["status"] == "PASSED_NATIVE_BUILDS_NO_OS_RUN"
    work = pathlib.Path(r["work"])
    assert work.is_dir() and not work.is_symlink()
    assert (
        work.name == "foundation-fed-native-YklLgR"
        and work.parent.resolve() == pathlib.Path(tempfile.gettempdir()).resolve()
    )
    ledgerpath = pathlib.Path(r["ledger"]["path"])
    assert sha(ledgerpath) == r["ledger"]["sha256"]
    ledger = read(ledgerpath)
    assert len(ledger) == 26
    archives = {}
    for p in ledger:
        archive = pathlib.Path(p["path"])
        data = archive.read_bytes()
        assert archive.is_file() and not archive.is_symlink()
        assert len(data) == p["bytes"]
        assert (
            "sha512-"
            + __import__("base64").b64encode(hashlib.sha512(data).digest()).decode()
            == p["integrity"]
        )
        archives[p["name"]] = p
    report = {
        "status": "VERIFYING_BEFORE_DELETE",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "frozenVerification": {
            "path": str(base / "verification.json"),
            "sha256": sha(base / "verification.json"),
        },
        "nativeReceipt": {"path": str(receipt), "sha256": sha(receipt)},
        "archiveLedger": {
            "path": str(ledgerpath),
            "sha256": sha(ledgerpath),
            "archiveCount": 26,
        },
        "preDeletionInstalledMembers": [],
        "actualServedEvidence": {},
        "deletedPaths": [],
        "retainedPaths": [],
    }

    def members(app, name):
        package = app / "node_modules" / name
        p = archives[name]
        assert package.is_dir() and not package.is_symlink()
        lock = read(app / "package-lock.json")
        assert lock["packages"]["node_modules/" + name]["integrity"] == p["integrity"]
        count = 0
        with tarfile.open(p["path"], "r:gz") as t:
            for member in p["files"]:
                actual = package / member
                assert actual.is_file() and not actual.is_symlink()
                data = t.extractfile("package/" + member).read()
                assert actual.read_bytes() == data
                report["preDeletionInstalledMembers"].append(
                    {
                        "consumer": str(app),
                        "package": name,
                        "member": member,
                        "sha256": sha(actual),
                    }
                )
                count += 1
        return count

    for c in r["consumers"]:
        app = pathlib.Path(c["app"])
        assert app.parent.resolve() == work.resolve()
        identity = read(app / "consumer.json")
        assert (
            identity["applicationId"] == c["applicationId"]
            and identity["name"] == c["name"]
        )
        assert (
            sum(
                members(app, name)
                for name in [
                    "@foundation/federation-build",
                    "@foundation/core",
                    "@foundation/connectivity",
                ]
            )
            == 37
        )
        assert (
            sha(c["android"]["apk"]) == c["android"]["sha256"]
            and sha(c["ios"]["archive"]) == c["ios"]["sha256"]
        )
    assert members(work / "cli", "@foundation/native-consumer") == 37
    assert len(report["preDeletionInstalledMembers"]) == 111
    report["consumerPublicMemberCount"] = 74
    report["installedCLIMemberCount"] = 37
    # All 24 actual remote responses remain verifiable against archived compiled outputs.
    remotechecks = []
    for platform, run in [("android", "android-r2"), ("ios", "ios-r1")]:
        runtime = base / "runtime" / run / "runtime-report.json"
        v = read(runtime)
        assert v["status"].startswith("PASSED_") and len(v["requests"]) == 12
        for request in v["requests"]:
            relative = pathlib.Path(*request["path"].split("?")[0].split("/")[3:])
            archived = (
                runtime.parent / (request["consumer"] + "-remote-products") / relative
            )
            assert archived.resolve().is_relative_to(base)
            assert (
                sha(archived) == request["sha256"]
                and archived.stat().st_size == request["bytes"]
            )
            remotechecks.append(
                {
                    "platform": platform,
                    "consumer": request["consumer"],
                    "stage": request["stage"],
                    "url": request["path"],
                    "archived": str(archived),
                    "sha256": sha(archived),
                    "bytes": archived.stat().st_size,
                }
            )
    report["actualServedEvidence"]["staticRemoteResponses"] = remotechecks
    # Android development host is an in-memory Repack compilation, not the dist Release host.
    mimepath = base / "runtime/android-r2/host-response-verification-r2.json"
    mime = read(mimepath)
    assert len(mime["responses"]) == 4
    host = []
    for entry in mime["responses"]:
        raw = pathlib.Path(entry["rawBodyFile"])
        js = pathlib.Path(entry["javascriptPart"]["path"])
        assert raw.resolve().is_relative_to(base) and js.resolve().is_relative_to(base)
        assert (
            sha(raw) == entry["sourceResponse"]["sha256"]
            and sha(js) == entry["javascriptPart"]["sha256"]
        )
        ct = entry["transportEnvelope"]
        message = email.parser.BytesParser(policy=email.policy.default).parsebytes(
            ("Content-Type: " + ct + "\r\nMIME-Version: 1.0\r\n\r\n").encode()
            + raw.read_bytes()
        )
        parts = [
            p
            for p in message.iter_parts()
            if p.get_content_type() == "application/javascript"
        ]
        assert len(parts) == 1 and not message.defects
        assert parts[0].get_payload(decode=True) == js.read_bytes()
        host.append(
            {
                "rawBody": str(raw),
                "rawBodySHA256": sha(raw),
                "javascriptMIMEPart": str(js),
                "javascriptSHA256": sha(js),
                "actualHostURL": entry["sourceResponse"]["url"],
            }
        )
    report["actualServedEvidence"].update(
        androidDevelopmentHostResponses=host,
        scope="Four dev=true host responses are raw captured multipart plus separately decoded JavaScript parts. They are not asserted equal to a dist Release host. Twenty-four static remote responses match archived compiled remote products. All these checks survive workspace deletion.",
    )
    # Capture exact ownership markers/locks and retained products before deleting only our workspace.
    markers = []
    for app in [work / "cli"] + [pathlib.Path(c["app"]) for c in r["consumers"]]:
        for name in ["consumer.json", "package.json", "package-lock.json"]:
            p = app / name
            if p.is_file():
                markers.append(
                    {"path": str(p), "bytes": p.stat().st_size, "sha256": sha(p)}
                )
    for c in r["consumers"]:
        p = pathlib.Path(c["ios"]["retainedApp"])
        assert p.is_relative_to(work)
        assert (
            sha(p / c["name"]) == c["ios"]["executableSHA256"]
            and sha(p / "main.jsbundle") == c["ios"]["bundleSHA256"]
        )
        markers.extend(
            [
                {"path": str(p / c["name"]), "sha256": sha(p / c["name"])},
                {"path": str(p / "main.jsbundle"), "sha256": sha(p / "main.jsbundle")},
            ]
        )
    report["preDeletionIdentityLockAndProductHashes"] = markers
    report["preDeletionIdentityRecordSHA256"] = hashlib.sha256(
        json.dumps(markers, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    report["preDeletionHashScope"] = (
        "Exact identity/lock/product/111 firstparty-member hashes, not an invented whole thirdparty dependency-tree digest."
    )
    process = subprocess.check_output(["ps", "-axo", "pid,command"], text=True)
    assert not any(str(work) in line for line in process.splitlines())
    report["ownedWorkspaceProcessesBeforeDelete"] = []
    for port in [8081, 9100]:
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1", port)) != 0
    sdk = pathlib.Path.home() / "Library/Android/sdk"
    devices = subprocess.check_output(
        [sdk / "platform-tools/adb", "devices", "-l"], text=True
    )
    assert not any(line.strip() for line in devices.splitlines()[1:])
    sim = json.loads(
        subprocess.check_output(["xcrun", "simctl", "list", "devices", "-j"])
    )
    owned = next(
        d
        for group in sim["devices"].values()
        for d in group
        if d["udid"] == "D1245761-6D7F-4434-A709-2C3F85FF6E9F"
    )
    assert owned["state"] == "Shutdown" and pathlib.Path(owned["dataPath"]).is_dir()
    avd = (
        pathlib.Path.home()
        / ".android/avd/foundation_connectivity_delivery_api34_20261024.avd"
    )
    assert avd.is_dir()
    report["beforeDeletionDeviceAndPorts"] = {
        "adbDevices": devices,
        "ownedIOS": owned,
        "ownedAndroidAVDDataDirectory": str(avd),
        "portsOffline": [8081, 9100],
    }
    oldruntime = read(base / "runtime/ios-r1/runtime-report.json")
    runtimework = pathlib.Path(oldruntime["temporaryWorkspace"])
    assert runtimework.parent.resolve() == pathlib.Path(
        tempfile.gettempdir()
    ).resolve() and runtimework.name.startswith("foundation-federation-ios-runtime-")
    assert not runtimework.exists()
    report["previousRuntimeTemporaryWorkspaceAlreadyAbsent"] = str(runtimework)
    report["deletedPaths"] = [
        {
            "path": str(work),
            "existedBefore": True,
            "directChildrenBefore": sorted(p.name for p in work.iterdir()),
            "identityAndProductHashRecord": report["preDeletionIdentityRecordSHA256"],
            "deletionScope": "Only receipt-owned CLI/app node_modules, Pods, native build outputs and retained app copies below this directory.",
        }
    ]
    shutil.rmtree(work)
    assert not work.exists()
    report["deletedPaths"][0]["absentAfter"] = True
    retained = [
        pathlib.Path.home() / ".gradle",
        pathlib.Path.home() / ".npm",
        pathlib.Path.home() / "Library/Caches/CocoaPods",
        pathlib.Path.home() / ".cache/codex-runtimes",
        avd,
        pathlib.Path(owned["dataPath"]),
        base,
        ledgerpath,
    ]
    report["retainedPaths"] = [
        {"path": str(p), "existsAfter": p.exists()} for p in retained
    ]
    assert all(p.exists() for p in retained)
    for port in [8081, 9100]:
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1", port)) != 0
    assert sha(base / "verification.json") == report["frozenVerification"]["sha256"]
    assert sha(ledgerpath) == report["archiveLedger"]["sha256"]
    assert sha(receipt) == report["nativeReceipt"]["sha256"]
    assert not runtimework.exists()
    report["status"] = "PASSED_FINAL_PRECISE_TEMPORARY_WORKSPACE_CLEANUP"
    report["noClearUninstallGrantWipeOrKeystoreAuthorityMutation"] = True
    report["sharedCachesUntouchedByCleanup"] = True
    report["allRuntimeEvidenceIndependentOfTemporaryPaths"] = True
    report["completedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    tool = pathlib.Path(__file__).resolve()
    report["executedTool"] = {
        "path": str(tool),
        "sha256": sha(tool),
        "utf8Source": tool.read_text(),
    }
    destination.write_text(json.dumps(report, indent=2) + "\n")
    print(str(destination))
    print(sha(destination))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--evidence", required=True)
    execute(p.parse_args())
