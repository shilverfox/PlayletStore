import copy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "retention", Path(__file__).with_name("retain.py")
)
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)


class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(
            prefix="foundation-retention-test-"
        )
        self.addCleanup(self.temporary.cleanup)
        self.root = (Path(self.temporary.name) / "archives").resolve()
        self.root.mkdir()
        self.policy = {
            "schemaVersion": 1,
            "root": "fixture",
            "suffixes": [".tgz", ".apk"],
            "protectedPrefixes": ["final/"],
            "excludedPrefixes": ["active/"],
        }
        for relative in [
            "final/current.apk",
            "old/intermediate.apk",
            "old/duplicate.apk",
        ]:
            self.file(relative).write_bytes(b"same immutable artifact" * 4096)
        self.file("old/upgrade-old.apk").write_bytes(b"necessary old version")
        self.file("old/upgrade-new.apk").write_bytes(b"necessary new version")
        self.file("old/report.json").write_text('{"original":true}\n')
        self.file("active/live.apk").write_bytes(b"active owned tool output")
        self.report = Path(self.temporary.name) / "receipt.json"

    def file(self, relative):
        p = self.root / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        return p

    def test_preserves_every_path_and_byte_and_deduplicates_real_inodes(self):
        plan = retention.build_plan(self.root, self.policy)
        original_protected = self.file("final/current.apk").stat().st_ino
        report = retention.apply_plan(plan, self.root, self.policy, self.report)
        self.assertEqual(len(report["applied"]), 2)
        self.assertEqual(
            report["status"], "PASSED_ALL_ARCHIVE_PATHS_AND_BYTES_PRESERVED"
        )
        for row in plan["archives"]:
            self.assertEqual(retention.digest(self.file(row["path"])), row["sha256"])
        self.assertEqual(
            self.file("final/current.apk").stat().st_ino, original_protected
        )
        self.assertEqual(
            self.file("old/intermediate.apk").stat().st_ino, original_protected
        )
        self.assertEqual(
            self.file("old/duplicate.apk").stat().st_ino, original_protected
        )
        self.assertEqual(
            self.file("old/report.json").read_text(), '{"original":true}\n'
        )
        self.assertTrue(self.file("old/upgrade-old.apk").is_file())
        self.assertTrue(self.file("old/upgrade-new.apk").is_file())
        self.assertEqual(retention.build_plan(self.root, self.policy)["actions"], [])
        self.assertGreater(report["allocatedArchiveBytesDecrease"], 0)

    def test_stale_plan_fails_before_any_target_is_replaced(self):
        plan = retention.build_plan(self.root, self.policy)
        original = self.file("old/duplicate.apk").stat().st_ino
        self.file("old/upgrade-new.apk").write_bytes(b"concurrent changed input")
        with self.assertRaisesRegex(ValueError, "Stale retention plan"):
            retention.apply_plan(plan, self.root, self.policy, self.report)
        self.assertEqual(self.file("old/duplicate.apk").stat().st_ino, original)

    def test_outside_symlink_and_active_tree_never_become_archive_candidates(self):
        outside = Path(self.temporary.name) / "outside.apk"
        outside.write_bytes(b"must not be changed")
        self.file("old/alias.apk").symlink_to(outside)
        plan = retention.build_plan(self.root, self.policy)
        self.assertFalse(
            any(
                row["path"].startswith("active/") or row["path"].endswith("alias.apk")
                for row in plan["archives"]
            )
        )
        bad = copy.deepcopy(plan)
        bad["actions"][0]["target"] = "../outside.apk"
        with self.assertRaises((ValueError, KeyError)):
            retention.apply_plan(bad, self.root, self.policy, self.report)
        self.assertEqual(outside.read_bytes(), b"must not be changed")

    def test_protected_target_and_mismatched_digest_are_rejected(self):
        plan = retention.build_plan(self.root, self.policy)
        bad = copy.deepcopy(plan)
        bad["actions"][0]["target"] = "final/current.apk"
        with self.assertRaisesRegex(ValueError, "protected"):
            retention.apply_plan(bad, self.root, self.policy, self.report)
        bad = copy.deepcopy(plan)
        bad["actions"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "Forged"):
            retention.apply_plan(bad, self.root, self.policy, self.report)

    def test_equal_bytes_with_distinct_permissions_are_not_merged(self):
        os.chmod(self.file("old/intermediate.apk"), 0o600)
        plan = retention.build_plan(self.root, self.policy)
        self.assertFalse(
            any(row["target"] == "old/intermediate.apk" for row in plan["actions"])
        )

    def test_old_report_cannot_be_injected_into_plan(self):
        plan = retention.build_plan(self.root, self.policy)
        value = self.file("old/report.json")
        plan["archives"].append(
            {
                "path": "old/report.json",
                "sha256": retention.digest(value),
                **retention.snapshot(value),
            }
        )
        with self.assertRaisesRegex(ValueError, "non-archive"):
            retention.apply_plan(plan, self.root, self.policy, self.report)

    def test_only_exact_reviewed_intermediate_is_removed_and_final_remains(self):
        original = "old/upgrade-old.apk"
        replacement = "old/upgrade-new.apk"
        self.policy["supersededArchives"] = [
            {
                "path": original,
                "sha256": retention.digest(self.file(original)),
                "supersededBy": replacement,
                "replacementSha256": retention.digest(self.file(replacement)),
                "reason": "same fixture family/configuration intermediate, not upgrade baseline",
            }
        ]
        plan = retention.build_plan(self.root, self.policy)
        receipt = retention.apply_plan(plan, self.root, self.policy, self.report)
        self.assertFalse(self.file(original).exists())
        self.assertEqual(self.file(replacement).read_bytes(), b"necessary new version")
        self.assertEqual(receipt["historicalPathsRemoved"], 1)
        self.assertEqual(
            receipt["prunedSupersededBinaries"][0]["supersededBy"], replacement
        )
        self.assertEqual(receipt["textEvidencePreservation"]["changes"], [])
        self.assertEqual(
            retention.build_plan(self.root, self.policy)["supersededPrunes"], []
        )

    def test_unknown_sha_missing_final_and_forged_prune_fail_closed(self):
        plan = retention.build_plan(self.root, self.policy)
        plan["supersededPrunes"] = [{"path": "old/upgrade-old.apk"}]
        with self.assertRaisesRegex(ValueError, "Unreviewed"):
            retention.apply_plan(plan, self.root, self.policy, self.report)
        self.policy["supersededArchives"] = [
            {
                "path": "old/upgrade-old.apk",
                "sha256": "0" * 64,
                "supersededBy": "old/upgrade-new.apk",
                "replacementSha256": retention.digest(self.file("old/upgrade-new.apk")),
                "reason": "invalid",
            }
        ]
        with self.assertRaisesRegex(ValueError, "rule/input mismatch"):
            retention.build_plan(self.root, self.policy)
        self.policy["supersededArchives"][0]["sha256"] = retention.digest(
            self.file("old/upgrade-old.apk")
        )
        self.file("old/upgrade-new.apk").unlink()
        with self.assertRaisesRegex(ValueError, "rule/input mismatch"):
            retention.build_plan(self.root, self.policy)


if __name__ == "__main__":
    unittest.main()
