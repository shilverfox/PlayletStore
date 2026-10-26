import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location(
    "inventory", Path(__file__).with_name("inventory.py")
)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class InventoryTests(unittest.TestCase):
    def test_unsafe_names_are_reported_without_extraction_or_content_exposure(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "fixture.apk"
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr("../escape.key", "DO-NOT-PRINT-SECRET")
                out.writestr("assets/diagnostics.json", "DO-NOT-PRINT-SECRET")
            row = mod.archive_inventory(archive)
            self.assertEqual(row["memberCount"], 2)
            self.assertIn("unsafe-member-path", row["flaggedMembers"][0]["signals"])
            self.assertNotIn("DO-NOT-PRINT", str(row))
            self.assertEqual(list(Path(directory).iterdir()), [archive])

    def test_unflagged_compiled_code_does_not_claim_absence(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "fixture.hap"
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr("ets/modules.abc", "FoundationDebug private key")
            row = mod.archive_inventory(archive)
            self.assertEqual(row["flaggedMembers"], [])
            self.assertIn("metadata only", row["scope"])
            self.assertNotIn("clean", row)

    def test_missing_source_and_oversized_inputs_explicitly_unproven(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertTrue(
                all(
                    row["status"] == "missing-or-not-plain-file"
                    for row in mod.source_inventory(root)
                )
            )
            first = root / next(iter(mod.SOURCE_RULES))
            first.parent.mkdir(parents=True)
            first.write_bytes(b"x" * (mod.LIMIT + 1))
            self.assertEqual(
                mod.source_inventory(root)[0]["status"], "not-scanned-size-limit"
            )
            self.assertEqual(
                mod.archive_inventory(root / "missing.hap")["status"],
                "missing-or-not-plain-file",
            )


if __name__ == "__main__":
    unittest.main()
