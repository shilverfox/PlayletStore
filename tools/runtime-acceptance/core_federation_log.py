"""Parse RN records with reversible macOS compact-log backslash encoding only."""

import hashlib
import json

PREFIX = "CORE_FEDERATION_RUNTIME "


def _object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("Duplicate JSON key in native record")
        value[key] = item
    return value


def decode_payload(raw):
    """Return the exact inner JSON text; never unescape JSON string values twice."""
    try:
        value = json.loads(raw, object_pairs_hook=_object)
        return value, raw, "plain-json"
    except json.JSONDecodeError:
        if r"\134" not in raw:
            raise
        decoded = raw.replace(r"\134", "\\")
        if decoded.replace("\\", r"\134") != raw:
            raise ValueError("Ambiguous mixed compact-log/plain backslash encoding")
        value = json.loads(decoded, object_pairs_hook=_object)
        return value, decoded, "compact-octal-backslash"


def parse_native_records(text, run_id, platform):
    found = {}
    for line_number, line in enumerate(text.splitlines(), 1):
        if PREFIX not in line:
            continue
        raw = line.split(PREFIX, 1)[1]
        value, decoded, encoding = decode_payload(raw)
        if not isinstance(value, dict):
            raise ValueError("Record must be an object")
        if value.get("runId") != run_id or value.get("platform") != platform:
            continue
        if not isinstance(value.get("realm"), str) or not isinstance(
            value.get("kind"), str
        ):
            raise ValueError("Missing runtime record identity")
        if (
            type(value.get("ordinal")) is not int
            or value["ordinal"] < 1
            or value.get("hermes") is not True
        ):
            raise ValueError("Invalid actual RN record ordering/Hermes marker")
        key = (value["realm"], value["ordinal"])
        binding = {
            "line": line_number,
            "rawPayload": raw,
            "rawUtf8Sha256": hashlib.sha256(raw.encode()).hexdigest(),
            "decodedPayload": decoded,
            "decodedUtf8Sha256": hashlib.sha256(decoded.encode()).hexdigest(),
            "encoding": encoding,
            "exactRoundtrip": (
                decoded == raw
                if encoding == "plain-json"
                else decoded.replace("\\", r"\134") == raw
            ),
        }
        if key in found:
            if found[key]["value"] != value:
                raise ValueError("Conflicting native records for one realm/ordinal")
            found[key]["bindings"].append(binding)
        else:
            found[key] = {"value": value, "bindings": [binding]}
    return list(found.values())
