#!/usr/bin/env python3
import json
import unittest
from core_federation_log import decode_payload, parse_native_records


class CompactLogTests(unittest.TestCase):
    def test_plain_unicode_and_json_escape_are_not_double_decoded(self):
        value = {"message": '中文🙂\x00\\n\\134"'}
        raw = json.dumps(value, ensure_ascii=False)
        actual, decoded, kind = decode_payload(raw)
        self.assertEqual(actual, value)
        self.assertEqual(decoded, raw)
        self.assertEqual(kind, "plain-json")

    def test_actual_runtime012_message_encoding(self):
        value = {
            "runId": "owned",
            "platform": "ios",
            "realm": "realm",
            "hermes": True,
            "ordinal": 12,
            "kind": "federation-error",
            "error": {
                "message": 'The getter for the shared module is not a function. This may be caused by setting "shared.import: false" without the host providing the corresponding lib. #RUNTIME-012\nargs: {"shareKey":"@foundation/core"}'
            },
        }
        original = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        raw = original.replace("\\", r"\134")
        actual, decoded, kind = decode_payload(raw)
        self.assertEqual(actual, value)
        self.assertEqual(decoded.encode(), original.encode())
        self.assertEqual(decoded.replace("\\", r"\134"), raw)
        self.assertEqual(kind, "compact-octal-backslash")
        parsed = parse_native_records(
            "native CORE_FEDERATION_RUNTIME " + raw, "owned", "ios"
        )
        self.assertTrue(parsed[0]["bindings"][0]["exactRoundtrip"])

    def test_no_guess_for_mixed_or_illegal_encoding(self):
        for raw in [
            r'{"message":"\134"broken}',
            r'{"message":"\134q"}',
            '{"message":"unterminated',
            r'{"message":"\134"one\"two\134""}',
        ]:
            with self.subTest(raw=raw), self.assertRaises(
                (ValueError, json.JSONDecodeError)
            ):
                decode_payload(raw)

    def test_duplicate_payloads_bind_both_lines_but_conflicts_fail(self):
        value = {
            "runId": "r",
            "platform": "ios",
            "realm": "s",
            "hermes": True,
            "ordinal": 1,
            "kind": "mounted",
        }
        line = "CORE_FEDERATION_RUNTIME " + json.dumps(value)
        self.assertEqual(
            len(parse_native_records(line + "\n" + line, "r", "ios")[0]["bindings"]), 2
        )
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            parse_native_records(
                line
                + "\nCORE_FEDERATION_RUNTIME "
                + json.dumps({**value, "kind": "fake"}),
                "r",
                "ios",
            )

    def test_duplicate_json_keys_are_ambiguous_and_rejected(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            decode_payload('{"ordinal":1,"ordinal":2}')


if __name__ == "__main__":
    unittest.main()
