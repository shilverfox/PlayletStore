#!/usr/bin/env python3
"""Offline verification of actual iOS OS records; never runs or patches an app."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from core_federation_log import parse_native_records

ROOT = Path(__file__).resolve().parents[2]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file(path):
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "bytes": len(data),
        "sha256": sha(data),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--build", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    runtime, build, out = (
        args.runtime.resolve(),
        args.build.resolve(),
        args.out.resolve(),
    )
    out.relative_to(ROOT / "artifacts/foundation-v2/core-federation")
    out.mkdir(parents=True, exist_ok=False)
    run = json.loads((runtime / "runtime-report.json").read_text())
    built = json.loads((build / "verification.json").read_text())
    assert run["runId"] == built["runId"] and run["platform"] == "ios"
    assert (
        built["status"] == "PASSED_TEST_JS_FEDERATION_BUILDS_NOT_OS"
        and not built["inputDrift"]
    )
    assert run["status"] == "FAILED" and run["error"] == "AssertionError()"
    assert (
        run["cleanup"]["errors"] == [] and run["cleanup"]["ownedDeviceNormallyStopped"]
    )
    assert run["cleanup"]["temporaryRootRemoved"] and run["cleanup"]["serverClosed"]
    assert run["scriptCacheRestored"]["matchesOriginalBytes"]
    assert run["nativeEvidenceArchivedAndRemoved"]["runDirectoryRemoved"]
    raw_file = runtime / "ios-native-console.log"
    text = raw_file.read_text()
    bindings = parse_native_records(text, run["runId"], "ios")
    (out / "native-record-bindings.json").write_text(
        json.dumps(bindings, indent=2, ensure_ascii=False) + "\n"
    )
    groups = {}
    for item in bindings:
        row = item["value"]
        groups.setdefault(row["realm"], []).append(row)
    assert len(groups) == 4 and len(bindings) >= 56
    lines = text.splitlines()
    stages = []
    for realm, rows in sorted(
        groups.items(), key=lambda pair: min(row["at"] for row in pair[1])
    ):
        rows.sort(key=lambda row: row["ordinal"])
        assert [row["ordinal"] for row in rows] == list(range(1, len(rows) + 1))
        assert len(rows) >= 14
        variant = rows[0]["variant"]
        assert all(row["variant"] == variant for row in rows)
        by_kind = {row["kind"]: row for row in rows}
        assert by_kind["mounted"]["nativeScriptManagerPresent"] is True
        assert by_kind["host-ready"]["acknowledged"]["hostPending"] is False
        assert by_kind["host-ready"]["acknowledged"]["recoveryRequired"] is False
        done = by_kind["completed"]
        remote = (
            "core_remote_incompatible"
            if variant == "incompatible"
            else "core_remote_good"
        )
        assert any(
            row["kind"] == "script-loaded" and row["scriptId"] == remote for row in rows
        )
        row_bindings = [
            b
            for item in bindings
            if item["value"]["realm"] == realm
            for b in item["bindings"]
        ]
        pids = {
            re.search(r"Boilerplate\[([0-9]+):", lines[b["line"] - 1]).group(1)
            for b in row_bindings
        }
        assert len(pids) == 1
        pid = pids.pop()
        if variant == "good":
            identity = by_kind["identity-confirmed"]
            for field in [
                "moduleScopeConstructorEqual",
                "scopeErrorConstructorEqual",
                "remoteInstanceOfHost",
                "hostInstanceOfRemote",
                "remoteRecognizesHostError",
                "hostRecognizesRemoteError",
            ]:
                assert identity[field] is True
            assert (
                identity["remoteMarker"]["realm"] == realm
                and identity["remoteMarker"]["runId"] == run["runId"]
            )
            lifetime = by_kind["lifetime-confirmed"]
            assert (
                lifetime["releases"] == 1
                and lifetime["producerAborted"] is True
                and lifetime["lateValueRejected"] is True
            )
            assert (
                lifetime["cancelledCode"] == "cancelled"
                and lifetime["disposedCode"] == "disposed"
                and lifetime["externalProducerStarted"] is False
            )
            assert done["outcome"] == "compatible-identity-and-lifetime"
            assert (
                len(done["remoteEvaluations"]) == 1
                and done["remoteEvaluations"][0]["realm"] == realm
            )
            label = "first" if not stages else "process-cold"
            screenshot = runtime / (label + ".png")
            fatal = []
        else:
            refusal = by_kind["shared-rejected"]
            error = by_kind["federation-error"]["error"]["message"]
            assert (
                "@foundation/core" in error and refusal["result"] == "resolved-nullish"
            )
            assert (
                refusal["remoteEvaluations"] == [] and done["remoteEvaluations"] == []
            )
            assert refusal["actualFederationErrors"][0]["message"] == error
            if variant == "incompatible":
                assert (
                    "0.1.0-next.0" in error
                    and "0.2.0" in error
                    and "does not satisfy" in error
                )
                assert done["outcome"] == "incompatible-version-rejected"
                label, screenshot = "incompatible", runtime / "incompatible.png"
                needle = "does not satisfy"
            else:
                assert (
                    "#RUNTIME-012" in error
                    and "shared.import: false" in error
                    and "host providing the corresponding lib" in error
                )
                assert done["outcome"] == "no-provider-rejected"
                label, screenshot = "no-provider", runtime / "failure.png"
                needle = "#RUNTIME-012"
            fatal = [
                {"line": n + 1, "excerpt": "\n".join(lines[n : n + 5])}
                for n, line in enumerate(lines)
                if "Boilerplate[" + pid + ":" in line
                and "Unhandled JS Exception" in line
                and needle in line
            ]
            assert fatal, "Original native global error must remain observable"
        proof = json.loads((runtime / (label + "-app-proof.json")).read_text())
        assert proof["before"]["entitlements"] == proof["after"]["entitlements"]
        assert proof["before"]["info"] == proof["after"]["info"]
        assert (
            proof["after"]["signatureVerified"]
            and proof["after"]["signatureScope"] == "codesign-strict-deep"
        )
        assert proof["actualAppFiles"]["main.jsbundle"] == sha(
            (build / "host/ios" / variant / "index.bundle").read_bytes()
        )
        expected_text = proof["nativeText"]
        if stages:
            assert expected_text == stages[0]["nativeText"]
        assert screenshot.is_file() and screenshot.stat().st_size > 0
        stages.append(
            {
                "label": label,
                "variant": variant,
                "pid": pid,
                "realm": realm,
                "ordinals": [1, rows[-1]["ordinal"]],
                "recordCount": len(rows),
                "outcome": done["outcome"],
                "screenshot": file(screenshot),
                "appProof": file(runtime / (label + "-app-proof.json")),
                "nativeText": expected_text,
                "nativeWholeByteIdenticalToOriginal": proof[
                    "originalNativeByteIdentical"
                ],
                "actualNativeFatal": fatal,
                "decodedOctalEventCount": sum(
                    any(
                        b["encoding"] == "compact-octal-backslash"
                        for b in item["bindings"]
                    )
                    for item in bindings
                    if item["value"]["realm"] == realm
                ),
            }
        )
    assert (
        len({s["pid"] for s in stages}) == 4 and len({s["realm"] for s in stages}) == 4
    )
    assert [s["variant"] for s in stages] == [
        "good",
        "good",
        "incompatible",
        "no-provider",
    ]
    requests = json.loads((runtime / "served-responses.json").read_text())
    for request in requests:
        assert (
            request["status"] == 200
            and request["platform"] == "ios"
            and request["source"]
        )
        original = build / request["source"]
        served = runtime / ("served-" + request["sha256"] + ".bundle")
        assert (
            sha(original.read_bytes()) == sha(served.read_bytes()) == request["sha256"]
        )
        assert len(served.read_bytes()) == request["bytes"]
    assert any(
        "incompatible" in r["source"] and "container.bundle" in r["source"]
        for r in requests
    )
    assert any(
        "good" in r["source"] and "container.bundle" in r["source"] for r in requests
    )
    for old in json.loads((runtime / "records.json").read_text()):
        actual = next(
            item["value"]
            for item in bindings
            if item["value"]["realm"] == old["realm"]
            and item["value"]["ordinal"] == old["ordinal"]
        )
        for key, value in actual.items():
            assert old[key] == value
    sources = [
        Path(__file__).resolve(),
        Path(__file__).with_name("core_federation_log.py"),
    ]
    (out / "executed-inputs.json").write_text(
        json.dumps(
            [{**file(p), "utf8Source": p.read_text()} for p in sources], indent=2
        )
        + "\n"
    )
    report = {
        "status": "PASS_ACTUAL_IOS_R3_CONTRACT_AFTER_LOSSLESS_OFFLINE_LOG_PARSE",
        "scope": "Read-only verification of the original actual RN/Hermes run. No device/build/installation was repeated. Original runner FAILED is retained, not rewritten.",
        "originalRunner": file(runtime / "runtime-report.json"),
        "originalRunnerStatus": run["status"],
        "originalParserFailure": run["error"],
        "build": file(build / "verification.json"),
        "runId": run["runId"],
        "rawNativeOSLog": file(raw_file),
        "bindings": file(out / "native-record-bindings.json"),
        "recordCount": len(bindings),
        "transportRequestCount": len(requests),
        "stages": stages,
        "cleanup": run["cleanup"],
        "cacheRestore": run["scriptCacheRestored"],
        "ownStagingCleanup": run["nativeEvidenceArchivedAndRemoved"],
        "limits": [
            "The negative real MF failures also enter native Unhandled JS Exception processing; no graceful failure/recovery or strict Promise rejection is promised.",
            "Negative remote body counters are actual synchronously logged completed/refused state; no event was inferred from absence or created by the parser.",
            "Compact-log octal decode is single-layer and exact roundtrip checked; plain JSON and JSON string contents are never decoded twice.",
            "No signed-manifest admission, product ReleaseHost fallback/healthy workflow, remote deployment or Harmony runtime is accepted here.",
            "Android uses separate build-r4/runtime android-r6. iOS uses build-r6 with iOS-only evidence sinks; this is not one same-source cross-platform OS run.",
        ],
    }
    (out / "verification.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    )
    print(
        json.dumps(
            {
                "status": report["status"],
                "recordCount": len(bindings),
                "stages": [(s["label"], s["pid"]) for s in stages],
                "reportSha256": sha((out / "verification.json").read_bytes()),
            }
        )
    )


if __name__ == "__main__":
    main()
