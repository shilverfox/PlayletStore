"""Fast, device-free guards for the runtime tool; native acceptance is separate."""

from pathlib import Path
import types
import unittest
from unittest.mock import patch

SCOPE = {
    "__name__": "app_info_guard_tests",
    "__file__": str(Path(__file__).with_name("android-app-info.py")),
}
exec(compile(Path(SCOPE["__file__"]).read_text(), SCOPE["__file__"], "exec"), SCOPE)


def reply(code=0, out="", err=""):
    return types.SimpleNamespace(returncode=code, stdout=out, stderr=err)


class RuntimeToolGuards(unittest.TestCase):
    def test_wrong_application_id_rejected_offline(self):
        with patch.object(
            SCOPE["subprocess"],
            "run",
            return_value=reply(out="package: name='org.other.app' versionCode='1'\n"),
        ) as run:
            with self.assertRaisesRegex(ValueError, "Refusing APK application-id"):
                SCOPE["validate_apk_identity"](Path("/unused.apk"))
            self.assertEqual(len(run.call_args_list), 1)
            self.assertTrue(str(run.call_args.args[0][0]).endswith("/aapt"))

    def test_owned_application_id_accepted_offline(self):
        with patch.object(
            SCOPE["subprocess"],
            "run",
            return_value=reply(
                out="package: name='org.example.appinfoconsumer' versionCode='1'\n"
            ),
        ):
            self.assertEqual(
                SCOPE["validate_apk_identity"](Path("/unused.apk")), SCOPE["PACKAGE"]
            )

    def test_offline_stop_state_is_unknown(self):
        with patch.object(
            SCOPE["subprocess"], "run", return_value=reply(1, err="offline")
        ):
            self.assertEqual(
                SCOPE["observe_consumer_stop"]("unused")["consumerStopped"], "unknown"
            )

    def test_remaining_process_is_not_stopped(self):
        with patch.object(
            SCOPE["subprocess"],
            "run",
            side_effect=[reply(out="device\n"), reply(out="12345\n")],
        ):
            self.assertIs(
                SCOPE["observe_consumer_stop"]("unused")["consumerStopped"], False
            )

    def test_no_pid_after_online_probe_is_stopped(self):
        with patch.object(
            SCOPE["subprocess"], "run", side_effect=[reply(out="device\n"), reply(1)]
        ):
            self.assertIs(
                SCOPE["observe_consumer_stop"]("unused")["consumerStopped"], True
            )


if __name__ == "__main__":
    unittest.main()
