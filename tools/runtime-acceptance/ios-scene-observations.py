#!/usr/bin/env python3
"""Post-process archived screenshot OCR; never rewrites original runtime evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import re


def verify(evidence):
    output = Path(evidence)
    runtime_path = output / "runtime-report.json"
    runtime = json.loads(runtime_path.read_text())
    report = {
        "sourceSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "inputReportSha256": hashlib.sha256(runtime_path.read_bytes()).hexdigest(),
        "scope": "Read-only screenshot OCR post-processing; I/l key alias, UUID line wrapping, and OCR O-to-0 inside UUID hex only. Original runtime report retained.",
        "runs": [],
    }
    for run in runtime["runs"]:
        stages = []
        for stage in run["stages"]:
            path = (
                output
                / f"{run['consumer']}-ios-{run['device']['version']}-{stage['stage']}-ocr.json"
            )
            text = "\n".join(row["text"] for row in json.loads(path.read_text()))
            match = re.search(r'realm[Il]d"\s*:\s*"([A-Fa-f0-9O\s-]+)"', text)
            assert match, text
            realm = re.sub(r"\s", "", match.group(1)).replace("O", "0")
            assert re.fullmatch(
                r"[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}", realm
            ), realm
            sequence = int(re.search(r'"sequence"\s*:\s*(\d+)', text).group(1))
            assert '"kind": "state"' in text and '"connection": "connected"' in text
            stages.append(
                {
                    "stage": stage["stage"],
                    "pid": stage["pid"],
                    "realmId": realm,
                    "sequence": sequence,
                    "connection": "connected",
                    "ocrSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                    "screenshotSha256": stage["screenshotSha256"],
                }
            )
        first, foreground, cold = stages
        assert [s["stage"] for s in stages] == ["first", "foreground", "cold"]
        assert (
            first["pid"] == foreground["pid"]
            and first["realmId"] == foreground["realmId"]
        )
        assert first["pid"] != cold["pid"] and first["realmId"] != cold["realmId"]
        report["runs"].append(
            {
                "consumer": run["consumer"],
                "iosVersion": run["device"]["version"],
                "stages": stages,
                "passed": True,
            }
        )
    assert len(report["runs"]) == 4
    report["passed"] = True
    (output / "observations-verified.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )
    print("4 identity/runtime combinations; 12 screenshot observations verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", required=True)
    verify(parser.parse_args().evidence)
