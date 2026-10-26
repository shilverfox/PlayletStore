#!/usr/bin/env python3
"""Reviewed content deduplication, confined to delivery archives in one root.

Plan first; apply requires the exact reviewed inventory. Atomic hardlinks preserve
historical paths and SHA bytes. This never edits reports, removes unique upgrade
samples, launches devices, or traverses build/shared caches outside the root.
"""
import argparse
import collections
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import uuid

REPO = Path(__file__).resolve().parents[2]
POLICY = Path(__file__).with_name("policy.json")


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write_new(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf8") as stream:
        json.dump(value, stream, indent=2, ensure_ascii=False)
        stream.write("\n")


def policy_at(path=POLICY):
    policy = json.loads(Path(path).read_text())
    if policy.get("schemaVersion") != 1 or not policy.get("suffixes"):
        raise ValueError("Invalid archive retention policy")
    return policy


def safe_file(root, relative):
    relative = Path(relative)
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("Archive path must remain relative to managed root")
    path = root / relative
    if path.is_symlink() or path.resolve() != path or not path.is_file():
        raise ValueError("Archive must be a non-symlink regular file: " + str(relative))
    if not path.is_relative_to(root):
        raise ValueError("Archive escaped retention root")
    return path


def snapshot(path):
    s = path.stat()
    if not stat.S_ISREG(s.st_mode):
        raise ValueError("Non-regular archive")
    return {
        "bytes": s.st_size,
        "allocatedBytes": s.st_blocks * 512,
        "device": s.st_dev,
        "inode": s.st_ino,
        "links": s.st_nlink,
        "mtimeNs": s.st_mtime_ns,
        "mode": stat.S_IMODE(s.st_mode),
        "uid": s.st_uid,
        "gid": s.st_gid,
    }


def du_bytes(root):
    return (
        int(subprocess.check_output(["du", "-sk", str(root)], text=True).split()[0])
        * 1024
    )


def inventory(root, policy):
    root = root.resolve(strict=True)
    records, hashes = [], {}
    for parent, directories, files in os.walk(root, followlinks=False):
        directories[:] = sorted(
            name
            for name in directories
            if not (Path(parent) / name).is_symlink()
            and not any(
                ((Path(parent) / name).relative_to(root).as_posix() + "/").startswith(
                    prefix
                )
                for prefix in policy.get("excludedPrefixes", [])
            )
        )
        for name in sorted(files):
            path = Path(parent) / name
            if path.is_symlink() or not name.endswith(tuple(policy["suffixes"])):
                continue
            relative = path.relative_to(root).as_posix()
            path = safe_file(root, relative)
            before = snapshot(path)
            key = (before["device"], before["inode"])
            value = (
                hashes.setdefault(key, digest(path))
                if key not in hashes
                else hashes[key]
            )
            after = snapshot(path)
            if (before["bytes"], before["mtimeNs"], before["inode"]) != (
                after["bytes"],
                after["mtimeNs"],
                after["inode"],
            ):
                raise ValueError("Archive changed while hashing: " + relative)
            records.append({"path": relative, "sha256": value, **before})
    return records


def protected(relative, policy):
    return any(relative.startswith(prefix) for prefix in policy["protectedPrefixes"])


def build_plan(root, policy):
    records = inventory(root, policy)
    by_path = {row["path"]: row for row in records}
    prunes = []
    for rule in policy.get("supersededArchives", []):
        original = by_path.get(rule["path"])
        if original is None:
            continue  # A previously applied rule is not an instruction to recreate old binaries.
        replacement = by_path.get(rule["supersededBy"])
        if (
            protected(rule["path"], policy)
            or not rule["path"].endswith((".apk", ".hap", ".aab"))
            or rule["path"].split("/")[0] != rule["supersededBy"].split("/")[0]
            or not replacement
            or original["sha256"] != rule["sha256"]
            or replacement["sha256"] != rule["replacementSha256"]
            or not rule.get("reason")
        ):
            raise ValueError("Superseded binary rule/input mismatch: " + rule["path"])
        prunes.append(rule)
    prune_paths = {rule["path"] for rule in prunes}
    groups = collections.defaultdict(list)
    for row in records:
        groups[
            (row["sha256"], row["bytes"], row["mode"], row["uid"], row["gid"])
        ].append(row)
    actions = []
    for group in groups.values():
        # Prefer the current frozen SDK as source; protected nodes are never targets.
        canonical = min(
            group,
            key=lambda row: (
                row["path"] in prune_paths,
                not protected(row["path"], policy),
                len(row["path"]),
                row["path"],
            ),
        )
        for row in group:
            if (
                (row["device"], row["inode"])
                == (canonical["device"], canonical["inode"])
                or protected(row["path"], policy)
                or row["path"] in prune_paths
            ):
                continue
            if row["device"] != canonical["device"]:
                continue
            actions.append(
                {
                    "canonical": canonical["path"],
                    "target": row["path"],
                    "sha256": row["sha256"],
                    "bytes": row["bytes"],
                    "expectedTarget": row,
                }
            )
    unique = {(r["device"], r["inode"]): r for r in records}
    targets = {a["target"] for a in actions} | prune_paths
    freed = sum(
        row["allocatedBytes"]
        for key, row in unique.items()
        if all(
            r["path"] in targets for r in records if (r["device"], r["inode"]) == key
        )
        and row["links"] == sum(1 for r in records if (r["device"], r["inode"]) == key)
    )
    return {
        "schemaVersion": 1,
        "kind": "reviewed-immutable-archive-hardlink-plan",
        "root": str(root.resolve()),
        "policy": policy,
        "policySha256": hashlib.sha256(
            json.dumps(policy, sort_keys=True).encode()
        ).hexdigest(),
        "before": {
            "rootDuBytes": du_bytes(root),
            "archivePaths": len(records),
            "logicalArchiveBytes": sum(r["bytes"] for r in records),
            "uniqueArchiveInodes": len(unique),
            "uniqueAllocatedArchiveBytes": sum(
                r["allocatedBytes"] for r in unique.values()
            ),
        },
        "estimatedReclaimableAllocatedBytes": freed,
        "actions": sorted(actions, key=lambda a: a["target"]),
        "supersededPrunes": prunes,
        "archives": records,
    }


def unchanged(row, path):
    now = snapshot(path)
    if (
        any(
            now[key] != row[key]
            for key in ("bytes", "device", "inode", "mtimeNs", "mode", "uid", "gid")
        )
        or digest(path) != row["sha256"]
    ):
        raise ValueError("Stale retention plan/input changed: " + str(path))


def text_evidence(root, policy):
    result = {}
    for parent, directories, files in os.walk(root, followlinks=False):
        directories[:] = sorted(
            name
            for name in directories
            if not (Path(parent) / name).is_symlink()
            and not any(
                ((Path(parent) / name).relative_to(root).as_posix() + "/").startswith(
                    prefix
                )
                for prefix in policy.get("excludedPrefixes", [])
            )
        )
        for name in sorted(files):
            path = Path(parent) / name
            if not path.is_symlink() and name.endswith(
                (".json", ".jsonl", ".log", ".txt")
            ):
                result[path.relative_to(root).as_posix()] = digest(path)
    return result


def apply_plan(plan, root, policy, report_path):
    root = root.resolve(strict=True)
    report_path = Path(report_path)
    if report_path.exists():
        raise ValueError("A fresh maintenance report path is required")
    if (
        plan.get("root") != str(root)
        or plan.get("kind") != "reviewed-immutable-archive-hardlink-plan"
        or plan.get("policy") != policy
    ):
        raise ValueError("Retention plan root/policy mismatch")
    originals = {row["path"]: row for row in plan["archives"]}
    if len(originals) != len(plan["archives"]):
        raise ValueError("Duplicate inventory path")
    # Validate the entire set before the first mutation, including non-targets.
    for relative, row in originals.items():
        if not relative.endswith(tuple(policy["suffixes"])) or any(
            relative.startswith(prefix) for prefix in policy.get("excludedPrefixes", [])
        ):
            raise ValueError(
                "Inventory cannot include reports, logs, excluded or other non-archive files"
            )
        unchanged(row, safe_file(root, relative))
    for action in plan["actions"]:
        source, target = action["canonical"], action["target"]
        if (
            protected(target, policy)
            or source == target
            or not target.endswith(tuple(policy["suffixes"]))
        ):
            raise ValueError("Invalid/protected hardlink target: " + target)
        if (
            originals[source]["sha256"] != originals[target]["sha256"]
            or originals[source]["bytes"] != originals[target]["bytes"]
        ):
            raise ValueError("Hardlink content mismatch")
        if any(
            originals[source][field] != originals[target][field]
            for field in ("device", "mode", "uid", "gid")
        ):
            raise ValueError(
                "Hardlinks must preserve archive permissions/owner/filesystem"
            )
        if (
            action["sha256"] != originals[target]["sha256"]
            or action["bytes"] != originals[target]["bytes"]
        ):
            raise ValueError("Forged retention action digest")
    reviewed_prunes = {
        rule["path"]: rule for rule in policy.get("supersededArchives", [])
    }
    for rule in plan.get("supersededPrunes", []):
        if (
            rule != reviewed_prunes.get(rule["path"])
            or rule["path"] not in originals
            or protected(rule["path"], policy)
        ):
            raise ValueError("Unreviewed/protected prune action")
        if rule["supersededBy"] in {
            r["path"] for r in plan.get("supersededPrunes", [])
        }:
            raise ValueError("Final replacement must remain online")
        if (
            originals[rule["path"]]["sha256"] != rule["sha256"]
            or originals[rule["supersededBy"]]["sha256"] != rule["replacementSha256"]
        ):
            raise ValueError("Prune action digest mismatch")
    text_before = text_evidence(root, policy)
    report = {
        "schemaVersion": 1,
        "kind": "immutable-archive-retention-receipt",
        "status": "RUNNING",
        "root": str(root),
        "before": plan["before"],
        "applied": [],
        "prunedSupersededBinaries": [],
        "uniqueArtifactsDeleted": 0,
        "historicalPathsRemoved": 0,
        "reportsOrLogsModified": False,
        "protectedTargetsModified": False,
    }
    try:
        for action in plan["actions"]:
            source, target = safe_file(root, action["canonical"]), safe_file(
                root, action["target"]
            )
            unchanged(originals[action["target"]], target)
            if digest(source) != action["sha256"]:
                raise ValueError("Canonical archive changed")
            temporary = target.with_name(".retention-" + uuid.uuid4().hex + ".link")
            try:
                os.link(source, temporary)
                if digest(temporary) != action["sha256"]:
                    raise ValueError("Hardlink byte verification failed")
                os.replace(temporary, target)
                if (target.stat().st_dev, target.stat().st_ino) != (
                    source.stat().st_dev,
                    source.stat().st_ino,
                ):
                    raise ValueError("Hardlink inode verification failed")
                report["applied"].append(
                    {
                        key: action[key]
                        for key in ("canonical", "target", "sha256", "bytes")
                    }
                )
            finally:
                temporary.unlink(missing_ok=True)
        for rule in plan.get("supersededPrunes", []):
            target = safe_file(root, rule["path"])
            unchanged(originals[rule["path"]], target)
            replacement = safe_file(root, rule["supersededBy"])
            if digest(replacement) != rule["replacementSha256"]:
                raise ValueError("Final replacement changed before prune")
            target.unlink()
            report["prunedSupersededBinaries"].append(
                {
                    **rule,
                    "bytes": originals[rule["path"]]["bytes"],
                    "availability": "Intermediate binary intentionally removed; original logs/JSON/SHA retained. This receipt is a replacement index, not a promise to recreate identical old binary bytes.",
                }
            )
        after = build_plan(root, policy)
        after_rows = {r["path"]: r for r in after["archives"]}
        removed = {rule["path"] for rule in plan.get("supersededPrunes", [])}
        if set(after_rows) != set(originals) - removed or any(
            (after_rows[p]["sha256"], after_rows[p]["bytes"])
            != (row["sha256"], row["bytes"])
            for p, row in originals.items()
            if p not in removed
        ):
            raise ValueError("Archive path/byte set changed unexpectedly")
        text_after = text_evidence(root, policy)
        if text_after != text_before:
            raise ValueError("Historical JSON/log/text evidence changed concurrently")
        report["textEvidencePreservation"] = {
            "files": len(text_before),
            "beforeSha256": hashlib.sha256(
                json.dumps(text_before, sort_keys=True).encode()
            ).hexdigest(),
            "afterSha256": hashlib.sha256(
                json.dumps(text_after, sort_keys=True).encode()
            ).hexdigest(),
            "changes": [],
        }
        report.update(
            status=(
                "PASSED_ARCHIVE_RETENTION_WITH_REVIEWED_INTERMEDIATE_REMOVAL"
                if removed
                else "PASSED_ALL_ARCHIVE_PATHS_AND_BYTES_PRESERVED"
            ),
            after=after["before"],
            historicalPathsRemoved=len(removed),
            uniqueArtifactsDeleted=len(
                {row["sha256"] for p, row in originals.items() if p in removed}
                - {row["sha256"] for row in after_rows.values()}
            ),
            rootDuBytesDecrease=plan["before"]["rootDuBytes"]
            - after["before"]["rootDuBytes"],
            allocatedArchiveBytesDecrease=plan["before"]["uniqueAllocatedArchiveBytes"]
            - after["before"]["uniqueAllocatedArchiveBytes"],
            remainingReplaceableDuplicateBytes=after[
                "estimatedReclaimableAllocatedBytes"
            ],
        )
    except BaseException as error:
        report.update(status="FAILED_WITH_PARTIAL_RECEIPT", error=repr(error))
        raise
    finally:
        write_new(report_path, report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["plan", "apply", "check"])
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    policy = policy_at()
    root = REPO / policy["root"]
    if args.mode == "check" and not root.exists():
        print(
            json.dumps({"status": "NO_LOCAL_MANAGED_ARTIFACTS", "root": policy["root"]})
        )
        return
    root = root.resolve(strict=True)
    if args.mode == "apply":
        if not args.plan or not args.report:
            parser.error("apply requires existing --plan and fresh --report")
        result = apply_plan(
            json.loads(args.plan.read_text()), root, policy, args.report
        )
    else:
        result = build_plan(root, policy)
        if args.mode == "plan":
            if not args.plan:
                parser.error("plan requires a fresh --plan path")
            write_new(args.plan, result)
        elif (
            result["before"]["uniqueAllocatedArchiveBytes"]
            > policy["maxAllocatedArchiveBytes"]
            or result["estimatedReclaimableAllocatedBytes"]
            > policy["maxReplaceableDuplicateBytes"]
        ):
            raise SystemExit(
                "Archive retention gate failed: inspect plan, preserve needed old/new samples and run reviewed cleanup"
            )
    print(
        json.dumps(
            {
                key: result[key]
                for key in (
                    "before",
                    "after",
                    "estimatedReclaimableAllocatedBytes",
                    "allocatedArchiveBytesDecrease",
                    "status",
                )
                if key in result
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
