#!/usr/bin/env python3
"""Read-only, bounded source signals and archive member inventory; never certifies release safety."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import tarfile
import zipfile

SOURCE_RULES = {
    "apps/mobile/android/app/build.gradle": {
        "debugSigningMention": r"signingConfig\s+signingConfigs\.debug",
        "internalHostPropertyMention": r"foundationInternalHost",
    },
    "apps/mobile/android/app/src/main/AndroidManifest.xml": {
        "cameraPermission": r"android.permission.CAMERA",
        "debugScheme": r"foundation-debug",
        "scanActivity": r"FoundationScanActivity",
    },
    "apps/mobile/android/app/src/main/res/xml/network_security_config.xml": {
        "cleartextDomainException": r'<domain-config\s+cleartextTrafficPermitted="true"',
    },
    "apps/mobile/ios/Boilerplate/Info.plist": {
        "debugScheme": r"foundation-debug",
        "cameraDescription": r"NSCameraUsageDescription",
        "localNetworking": r"NSAllowsLocalNetworking",
    },
    "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj": {
        "debugSourceMention": r"FoundationDebug.mm in Sources",
        "internalDisabledMention": r"FOUNDATION_INTERNAL_HOST = NO",
    },
    "apps/mobile/src/foundation/DebugHost.tsx": {
        "fixtureImport": r"import fixture from './installationFixture.json'",
    },
    "apps/harmony/harmony/entry/src/main/module.json5": {
        "cameraPermission": r"ohos.permission.CAMERA",
    },
    "apps/harmony/harmony/entry/src/main/resources/base/profile/main_pages.json": {
        "scannerPage": r"pages/Scanner",
    },
    "apps/harmony/harmony/entry/src/main/ets/foundation/InternalBuild.ets": {
        "internalDisabled": r"FOUNDATION_INTERNAL_HOST: boolean = false",
    },
    "apps/harmony/harmony/entry/src/main/ets/foundation/FoundationDebug.ets": {
        "dualDebugGuard": r"BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST",
    },
}
LIMIT = 2 * 1024 * 1024
MAX_MEMBERS = 50000


def digest_file(p):
    sha = hashlib.sha256()
    with p.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def source_inventory(root):
    result = []
    for relative, rules in SOURCE_RULES.items():
        p = root / relative
        row = {"path": relative}
        if not p.is_file() or p.is_symlink():
            row["status"] = "missing-or-not-plain-file"
        elif p.stat().st_size > LIMIT:
            row["status"] = "not-scanned-size-limit"
        else:
            raw = p.read_bytes()
            text = raw.decode("utf-8")
            row.update(
                status="scanned",
                sha256=hashlib.sha256(raw).hexdigest(),
                signals={
                    name: [
                        text.count("\n", 0, m.start()) + 1
                        for m in re.finditer(pattern, text)
                    ]
                    for name, pattern in rules.items()
                },
            )
        result.append(row)
    return result


def classify_member(name):
    # Only filenames. Neither a sensitive-looking name nor its absence proves contents.
    path = PurePosixPath(name)
    signals = []
    if path.is_absolute() or ".." in path.parts:
        signals.append("unsafe-member-path")
    if re.search(
        r"(fixture|diagnostic|foundationdebug|scanner|test[_-]?key)", name, re.I
    ):
        signals.append("review-debug-name")
    if re.search(r"\.(p12|pfx|keystore|jks|key)$", name, re.I):
        signals.append("review-key-container-name")
    return signals


def archive_inventory(p):
    row = {
        "path": str(p),
        "status": "not-inspected",
        "scope": "member metadata only; no extraction/decompilation/content scan",
    }
    if not p.is_file() or p.is_symlink():
        row["status"] = "missing-or-not-plain-file"
        return row
    row.update(bytes=p.stat().st_size, sha256=digest_file(p))

    def collect(members):
        flagged, count = [], 0
        for name in members:
            count += 1
            if count > MAX_MEMBERS:
                raise ValueError("archive-member-limit")
            flags = classify_member(name)
            if flags:
                flagged.append({"name": name, "signals": flags})
        return count, flagged

    try:
        if zipfile.is_zipfile(p):
            with zipfile.ZipFile(p) as archive:
                # Zip central directory must fit memory; chosen artifacts are trusted local evidence.
                count, flagged = collect(info.filename for info in archive.infolist())
        else:
            with tarfile.open(p, "r|*") as archive:
                count, flagged = collect(info.name for info in archive)
        row.update(status="inventoried", memberCount=count, flaggedMembers=flagged)
    except (ValueError, OSError, tarfile.TarError, zipfile.BadZipFile):
        row.update(status="unproven-invalid-or-over-limit")
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root", type=Path, default=Path(__file__).resolve().parents[2]
    )
    parser.add_argument("--artifact", type=Path, action="append", default=[])
    args = parser.parse_args()
    print(
        json.dumps(
            {
                "schemaVersion": 1,
                "scope": "source signals plus selected local archive member metadata",
                "releaseSafetyProven": False,
                "limitations": [
                    "No target build setting evaluation or merged manifest decoding",
                    "No dex/ABC/Hermes/native binary, signing, secret or reachable-entry audit",
                    "No claim that unflagged members contain no debug code",
                ],
                "sources": source_inventory(args.root),
                "artifacts": [archive_inventory(p) for p in args.artifact],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
