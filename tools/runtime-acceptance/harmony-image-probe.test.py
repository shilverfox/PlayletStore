#!/usr/bin/env python3
"""Host-only preparation checks. Never launches/builds a HAP or models authority."""
import ast
import copy
import io
import pathlib
import runpy
import subprocess
import sys
import tempfile
import unittest
from PIL import Image
from harmony_image_observer import (
    check_visual,
    pattern_png,
    pattern_count,
    validate_record,
    require_image_app_id,
    COUNTERS,
)

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]


class ScreenshotOracle(unittest.TestCase):
    def screen(self, patterns):
        canvas = Image.new("RGB", (520, 280), "white")
        for index, name in enumerate(patterns):
            tile = Image.open(io.BytesIO(pattern_png(name))).resize(
                (160, 160), Image.Resampling.NEAREST
            )
            canvas.paste(tile, (20 + 172 * index, 40))
        output = io.BytesIO()
        canvas.save(output, format="JPEG", quality=90)
        output.seek(0)
        return output

    def test_real_fixture_png_decodes(self):
        image = Image.open(io.BytesIO(pattern_png("a")))
        self.assertEqual(image.format, "PNG")
        self.assertEqual(image.size, (32, 32))
        self.assertNotEqual(image.getpixel((2, 2)), image.getpixel((20, 20)))

    def test_visible_pattern(self):
        self.assertTrue(
            check_visual(self.screen(["a"]), "public-visible", {"a": 1, "b": 0})[
                "passed"
            ]
        )

    def test_duplicate_owner_pixels_rejected(self):
        self.assertFalse(
            check_visual(
                self.screen(["a", "a"]), "private-a-owner-isolation", {"a": 1, "b": 0}
            )["passed"]
        )
        self.assertEqual(pattern_count(self.screen(["a", "a"]), "a"), 2)

    def test_old_identity_pixels_rejected(self):
        self.assertFalse(
            check_visual(
                self.screen(["a", "b"]), "retire-a-preserves-b", {"a": 0, "b": 1}
            )["passed"]
        )
        self.assertTrue(
            check_visual(self.screen(["b"]), "retire-a-preserves-b", {"a": 0, "b": 1})[
                "passed"
            ]
        )

    def test_release_empty_and_still_visible(self):
        self.assertTrue(
            check_visual(self.screen([]), "release-b-empty", {"a": 0, "b": 0})["passed"]
        )
        self.assertFalse(
            check_visual(self.screen(["b"]), "release-b-empty", {"a": 0, "b": 0})[
                "passed"
            ]
        )

    def test_incomplete_colored_area_is_not_fixture(self):
        output = io.BytesIO()
        Image.new("RGB", (300, 200), (224, 36, 62)).save(output, format="PNG")
        output.seek(0)
        self.assertEqual(pattern_count(output, "a"), 0)

    def test_untrusted_barrier_rejected(self):
        for name, expected in [
            ("unknown", {"a": 0, "b": 0}),
            ("public-visible", {"a": 0, "b": 0}),
        ]:
            with self.assertRaises(AssertionError):
                check_visual(self.screen([]), name, expected)


class PreparationBoundary(unittest.TestCase):
    def test_emulator_guard_preserves_other_platform_and_rejects_live_harmony(self):
        check = runpy.run_path(str(HERE / "harmony-session-runtime.py"))[
            "has_harmony_emulator"
        ]
        self.assertFalse(
            check(
                "23124 /Users/lee/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64"
            )
        )
        self.assertTrue(
            check(
                "12 /Applications/DevEco-Studio.app/Contents/tools/emulator/qemu/darwin-aarch64/qemu-system-aarch64"
            )
        )
        self.assertTrue(
            check("13 /Applications/DevEco-Studio.app/Contents/tools/emulator/Emulator")
        )

    def test_records_do_not_export_unbounded_native_error_or_credentials(self):
        row = {
            "ordinal": 1,
            "kind": "error",
            "run": "owned-run",
            "timestamp": 1,
            "value": {"code": "E_IMAGE_PROBE", "counts": dict.fromkeys(COUNTERS, 0)},
        }
        validate_record(row, "owned-run")
        for change in ["code", "secret", "counter", "run"]:
            bad = copy.deepcopy(row)
            if change == "code":
                bad["value"]["code"] = "E_ARBITRARY_PAYLOAD"
            if change == "secret":
                bad["value"]["credentials"] = "do-not-export"
            if change == "counter":
                bad["value"]["counts"]["rawPending"] = "not-a-number"
            if change == "run":
                bad["run"] = "foreign"
            with self.assertRaises(AssertionError):
                validate_record(bad, "owned-run")

    def test_image_identity_cannot_replace_other_session_probe(self):
        require_image_app_id("org.foundation.sessionprobeimage20261101")
        for name in [
            "org.foundation.sessionprobea20261025",
            "org.foundation.sessionprobeimage",
            "org.foundation.sessionprobeimage../old",
        ]:
            with self.assertRaises(AssertionError):
                require_image_app_id(name)

    def test_python_entrypoints_parse_without_execution(self):
        for name in [
            "harmony-session-build.py",
            "harmony-session-runtime.py",
            "harmony_image_observer.py",
        ]:
            ast.parse((HERE / name).read_text(), filename=name)

    def test_image_probe_cannot_enter_normal_prepare(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / "not-created"
            result = subprocess.run(
                [
                    sys.executable,
                    str(HERE / "harmony-session-build.py"),
                    "--ledger",
                    str(pathlib.Path(tmp) / "not-read"),
                    "--out",
                    str(out),
                    "--image-probe",
                    "--phase",
                    "prepare",
                ],
                capture_output=True,
                text=True,
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("restricted to --phase probe", result.stderr)
            self.assertFalse(out.exists())

    def test_probe_uses_registered_public_rn_component(self):
        probe = (HERE / "harmony-image-probe.js").read_text()
        self.assertIn('from "@foundation/image/native"', probe)
        self.assertIn('from "@foundation/image/FoundationImage"', probe)
        self.assertIn("await loaderA.release(local.token)", probe)
        # The release barrier occurs before any subsequent binding update.
        after = probe.split("await loaderA.release(local.token)", 1)[1].split(
            'await visual("public-release-empty"', 1
        )[0]
        self.assertNotIn("render(", after)
        self.assertNotIn("requireNativeComponent(", probe)
        build = (HERE / "harmony-session-build.py").read_text()
        self.assertIn("new HostSessionImageIdentityAccess()", build)
        self.assertIn("FoundationImagePackage.h", build)
        package = (
            ROOT
            / "packages/foundation-native-image/harmony/src/main/ets/FoundationImagePackage.ets"
        ).read_text()
        self.assertIn(
            "createWrappedCustomRNComponentBuilderByComponentNameMap", package
        )
        self.assertIn("wrapBuilder(buildFoundationImageView)", package)
        descriptor = (
            ROOT
            / "packages/foundation-native-image/harmony/src/main/cpp/FoundationImagePackage.h"
        ).read_text()
        self.assertIn("FoundationImageView", descriptor)
        self.assertNotIn("createPixelMap", probe)


if __name__ == "__main__":
    unittest.main(verbosity=2)
