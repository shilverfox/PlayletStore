#!/usr/bin/env python3
"""Offline identity audit for passively recorded original Repack HTTP responses."""
import argparse, email.parser, email.policy, hashlib, json, pathlib


def verify(directory, output):
    root = pathlib.Path(directory).resolve()
    target = pathlib.Path(output).resolve()
    assert not target.exists()
    results = []
    for d in sorted(root.glob("*-host-http")):
        for line in (d / "responses.jsonl").read_text().splitlines():
            row = json.loads(line)
            if "bodyFile" not in row or ".bundle" not in row["url"]:
                continue
            file = d / row["bodyFile"]
            assert file.parent == d and file.is_file()
            raw = file.read_bytes()
            assert (
                len(raw) == row["bytes"]
                and hashlib.sha256(raw).hexdigest() == row["sha256"]
            )
            ct = row["headers"].get("content-type", "")
            entry = {
                "sourceResponse": row,
                "rawBodyHashVerified": True,
                "rawBodyFile": str(file),
                "transportEnvelope": ct,
            }
            if ct.startswith("multipart/"):
                msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(
                    ("Content-Type: " + ct + "\r\nMIME-Version: 1.0\r\n\r\n").encode()
                    + raw
                )
                assert msg.is_multipart() and not msg.defects
                parts = [
                    p
                    for p in msg.iter_parts()
                    if p.get_content_type() == "application/javascript"
                ]
                assert len(parts) == 1
                part = parts[0]
                assert not part.defects
                data = part.get_payload(decode=True)
                digest = hashlib.sha256(data).hexdigest()
                p = d / (digest + "-javascript.bundle")
                if p.exists():
                    assert p.read_bytes() == data
                else:
                    p.write_bytes(data)
                entry["javascriptPart"] = {
                    "path": str(p),
                    "sha256": digest,
                    "bytes": len(data),
                    "headers": dict(part.items()),
                }
            results.append(entry)
    assert len(results) == 4
    tool = pathlib.Path(__file__).resolve()
    target.write_text(
        json.dumps(
            {
                "status": "PASSED_RAW_HTTP_BODY_AND_MIME_PART_IDENTITIES",
                "responses": results,
                "scope": "Original captured bodies are multipart transport; extracted JavaScript has its separate MIME-part identity. No raw ESM/source-map equivalence claim.",
                "executedTool": {
                    "path": str(tool),
                    "sha256": hashlib.sha256(tool.read_bytes()).hexdigest(),
                    "utf8Source": tool.read_text(),
                },
            },
            indent=2,
        )
        + "\n"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--runtime-directory", required=True)
    p.add_argument("--output", required=True)
    a = p.parse_args()
    verify(a.runtime_directory, a.output)
