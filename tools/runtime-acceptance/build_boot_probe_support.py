"""Pure observer/identity gates shared by the Boot test driver and tests."""

import json
from pathlib import Path
import re
import subprocess


def assert_install_preserved(before, after, platform):
    assert (
        before["sealedLedgerSha256"] == after["sealedLedgerSha256"]
    ), "Sealed ledger bytes changed during install before startup"
    assert before["sealedLedgerBytes"] == after["sealedLedgerBytes"]
    if platform == "android":
        assert (
            before["uid"] == after["uid"]
        ), "Android UID changed during same-install upgrade"
        assert (
            before["firstInstallTime"] == after["firstInstallTime"]
        ), "Android firstInstallTime changed"
    else:
        assert (
            before["embeddedIdentity"] == after["embeddedIdentity"]
        ), "Installed Keychain signature group changed"
        assert (
            before["mcm"]["identifier"] == after["mcm"]["identifier"]
        ), "MCM logical app identity changed"
        # Record actual before/after first. An OS container migration must be
        # reviewed explicitly; a changed path alone is not reported as data loss.
        assert (
            before["container"] == after["container"]
            and before["mcm"]["uuid"] == after["mcm"]["uuid"]
        ), "Container identity changed; raw ledger may be retained, explicit review required"


def checked_stage_rows(rows, selected):
    assert rows and [r["ordinal"] for r in rows] == list(range(1, len(rows) + 1))
    assert len({r["realm"] for r in rows}) == 1
    assert all(
        r["hermes"] is True
        and r["stageToken"] == selected["stageToken"]
        and r["phase"] == selected["phase"]
        for r in rows
    )
    assert not any(r["kind"] == "failed" for r in rows)
    completed = [r for r in rows if r["kind"] == "completed"]
    assert len(completed) == 1 and completed[0] is rows[-1]
    state = completed[0]["value"]["state"]
    assert (
        state["recoveryRequired"] is False
        and state["hostFailures"] == 0
        and state["hostPending"] is False
    )
    assert "r-" + "1" * 64 in state["blockedReleaseIds"]
    if selected["phase"] == "external-first":
        methods = {
            "getState",
            "markHostReady",
            "beginRelease",
            "markRelease",
            "beginReleaseScoped",
            "cancelRelease",
            "getPolicyCancellation",
            "ackPolicyCancellation",
            "prepareReleaseHealth",
            "getReleaseHealth",
            "ackReleaseHealth",
        }
        actual = {r["value"]["name"] for r in rows if r["kind"] == "native-call"}
        assert methods <= actual
    return completed[0]


def product_identity(root, source, platform, mode, package, report):
    """Read-only inspection must complete before any adb/sim mutation."""
    sdk = Path.home() / "Library/Android/sdk"
    keys = (
        ["external-" + platform]
        if mode == "external"
        else ["main-old-" + platform, "main-new-" + platform]
    )
    report["preMutationIdentityChecks"] = []
    certs = []
    for key in keys:
        row = source["originalProducts"][key]
        if platform == "android":
            file = root / row["path"]
            result = subprocess.run(
                [
                    str(sdk / "cmdline-tools/latest/bin/apkanalyzer"),
                    "manifest",
                    "application-id",
                    str(file),
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            assert result.returncode == 0 and result.stdout.strip() == package
            signer = sdk / "build-tools/35.0.0/apksigner"
            result = subprocess.run(
                [str(signer), "verify", "--print-certs", str(file)],
                capture_output=True,
                text=True,
                timeout=60,
            )
            assert result.returncode == 0
            hashes = re.findall(
                r"(?:certificate SHA-256 digest|SHA-256):\s*([a-fA-F0-9]{64})",
                result.stdout,
            )
            assert hashes
            certs.append(set(h.lower() for h in hashes))
            report["preMutationIdentityChecks"].append(
                {
                    "key": key,
                    "applicationId": package,
                    "signature": result.stdout,
                    "archiveSha256": row["sha256"],
                }
            )
        else:
            proof = json.loads(
                (root / source["products"][key]["nativeProof"]).read_text()
            )
            assert proof["before"]["info"]["CFBundleIdentifier"] == package
            assert proof["after"]["info"] == proof["before"]["info"]
            assert proof["after"]["entitlements"] == proof["before"]["entitlements"]
            assert proof["before"]["adHoc"] is True and proof["after"]["adHoc"] is True
            report["preMutationIdentityChecks"].append(
                {
                    "key": key,
                    "applicationId": package,
                    "embeddedIdentity": proof["after"]["entitlements"],
                    "originalArchiveSha256": row["sha256"],
                    "testJsArchiveSha256": source["products"][key]["sha256"],
                }
            )
    if platform == "android":
        assert all(c == certs[0] for c in certs)
    elif len(keys) == 2:
        assert (
            report["preMutationIdentityChecks"][0]["embeddedIdentity"]
            == report["preMutationIdentityChecks"][1]["embeddedIdentity"]
        )
