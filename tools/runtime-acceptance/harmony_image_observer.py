"""Test-only fixture PNG and screenshot oracle; never substitutes for native load.
The device runner must supply actual uitest screenshots. Synthetic images test
this oracle only, not Harmony PixelMap rendering or authority.
"""

import re, struct, zlib

PALETTES = {
    "a": [(224, 36, 62), (25, 185, 75), (37, 86, 224), (244, 197, 35)],
    "b": [(24, 196, 213), (201, 39, 204), (236, 116, 28), (75, 35, 120)],
}
VISUALS = {
    "public-visible": {"a": 1, "b": 0},
    "public-release-empty": {"a": 0, "b": 0},
    "private-a-owner-isolation": {"a": 1, "b": 0},
    "cancel-keeps-existing-a": {"a": 1, "b": 0},
    "retire-a-preserves-b": {"a": 0, "b": 1},
    "release-b-empty": {"a": 0, "b": 0},
    "cold-b-visible": {"a": 0, "b": 1},
    "cold-release-empty": {"a": 0, "b": 0},
}


def pattern_png(name="a", size=32):
    assert name in PALETTES and size >= 4 and size % 2 == 0
    palette = PALETTES[name]

    def chunk(kind, data):
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    rows = b"".join(
        b"\x00"
        + b"".join(
            bytes(palette[(y >= size // 2) * 2 + (x >= size // 2)]) for x in range(size)
        )
        for y in range(size)
    )
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def groups(values, minimum=12):
    result, start = [], None
    for index, value in enumerate([*values, 0]):
        if value and start is None:
            start = index
        if not value and start is not None:
            if index - start >= minimum:
                result.append((start, index))
            start = None
    return result


def pattern_count(screenshot, name):
    from PIL import Image, ImageChops

    image = Image.open(screenshot).convert("RGB")
    palette = PALETTES[name]
    channels = image.split()
    masks = [
        channel.point(
            lambda v, expected=expected: 255 if abs(v - expected) <= 24 else 0
        )
        for channel, expected in zip(channels, palette[0])
    ]
    mask = ImageChops.multiply(ImageChops.multiply(masks[0], masks[1]), masks[2])
    count = 0
    for x0, x1 in groups(mask.getprojection()[0]):
        for y0, y1 in groups(mask.crop((x0, 0, x1, image.height)).getprojection()[1]):
            width, height = x1 - x0, y1 - y0
            if abs(width - height) > max(6, width * 0.12):
                continue
            if x0 + 2 * width > image.width or y0 + 2 * height > image.height:
                continue
            points = [
                (x0 + width // 2, y0 + height // 2),
                (x0 + 3 * width // 2, y0 + height // 2),
                (x0 + width // 2, y0 + 3 * height // 2),
                (x0 + 3 * width // 2, y0 + 3 * height // 2),
            ]
            if all(
                all(
                    abs(actual - want) <= 24
                    for actual, want in zip(image.getpixel(point), color)
                )
                for point, color in zip(points, palette)
            ):
                count += 1
    return count


def check_visual(screenshot, name, expected):
    assert name in VISUALS and expected == VISUALS[name], "Untrusted visual expectation"
    actual = {key: pattern_count(screenshot, key) for key in PALETTES}
    return {
        "passed": actual == expected,
        "actualPatternCounts": actual,
        "expectedPatternCounts": expected,
        "scope": "actual screenshot pixels only; does not prove authority by itself",
    }


SAFE_CODES = {
    "E_PROBE_CONFIGURATION",
    "E_IMAGE_PROBE",
    "E_CANCELLED",
    "E_PROBE_HTTP",
    "E_VISUAL_BARRIER",
    "E_VISUAL_BARRIER_TIMEOUT",
    "E_NETWORK_BARRIER_TIMEOUT",
    "E_PROBE_PHASE",
    "E_BOOT_RECOVERY",
    "E_SESSION2_REQUIRED",
    "E_TOKEN_VIEW_REQUIRED",
    "E_FOREIGN_SESSION",
    "E_COLD_RESTORE",
    "E_SESSION2_NOT_READY",
    "E_LOCAL_QUERY",
    "E_PRIVATE_QUERY",
    "E_CANCEL_RACE",
    "E_RETIRED_LATE_TOKEN",
    "E_RETIRE_RACE",
    "E_FIXTURE_PNG",
    "E_OLD_IDENTITY_ACCEPTED",
    "E_CHECKPOINT",
    "E_COLD_RETIREMENT",
    "E_RAW_NOT_DRAINED",
    "E_IMAGE_IDENTITY_RETIRED",
    "E_IMAGE_IDENTITY_STALE",
    "E_IMAGE_IDENTITY_REQUIRED",
    "E_IMAGE_CANCELLED",
}
COUNTERS = {
    "loaded",
    "released",
    "rawPending",
    "cancelled",
    "retiredRejected",
    "queries",
    "restored",
}


def validate_record(row, expected_run):
    """Allow only bounded counters, fixed enum labels and explicit qualification flags."""
    assert type(row) is dict and set(row) == {
        "ordinal",
        "kind",
        "run",
        "timestamp",
        "value",
    }
    assert row["run"] == expected_run
    assert type(row["ordinal"]) is int and 1 <= row["ordinal"] <= 100
    assert type(row["timestamp"]) is int and 0 <= row["timestamp"] < 2**53
    value = row["value"]
    assert type(value) is dict
    expected = {
        "attached": {"phase", "fixtureAuthentication", "restored", "counts"},
        "visual-request": {"name", "patterns", "counts"},
        "complete": {
            "phase",
            "fixtureAuthentication",
            "backendAuthenticationQualified",
            "source3Qualified",
            "counts",
        },
        "error": {"code", "counts"},
    }
    assert row["kind"] in expected and set(value) == expected[row["kind"]]
    assert type(value["counts"]) is dict and set(value["counts"]) == COUNTERS
    assert all(type(v) is int and 0 <= v <= 100 for v in value["counts"].values())
    if row["kind"] in ["attached", "complete"]:
        assert (
            value["phase"] in ["first", "cold"]
            and value["fixtureAuthentication"] is True
        )
    if row["kind"] == "attached":
        assert type(value["restored"]) is int and 0 <= value["restored"] <= 100
    if row["kind"] == "complete":
        assert (
            value["backendAuthenticationQualified"] is False
            and value["source3Qualified"] is False
        )
    if row["kind"] == "visual-request":
        assert value["name"] in VISUALS and value["patterns"] == VISUALS[value["name"]]
        assert all(type(v) is int for v in value["patterns"].values())
    if row["kind"] == "error":
        assert value["code"] in SAFE_CODES


def require_image_app_id(app_id):
    assert type(app_id) is str and re.fullmatch(
        r"org[.]foundation[.]sessionprobeimage[a-z0-9]{1,40}", app_id
    ), "Use a distinct, persistent image probe application identity"
