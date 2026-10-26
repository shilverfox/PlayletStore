"""Shared assertions for actual two-process Session authentication observations."""


def control_for_stage(stages, expected_installation=None):
    if not stages:
        return {"phase": "login", "expectedInstallation": expected_installation}
    return {
        "phase": "cold",
        "expected": stages[0]["terminal"]["value"]["session"],
        "expectedInstallation": expected_installation,
    }


def validate_auth_restoration(stages):
    assert len(stages) == 2
    first, cold = stages
    assert first["pid"] != cold["pid"]
    assert first["terminal"]["label"] == "authenticated"
    assert cold["terminal"]["label"] == "restored-and-logged-out"
    a = first["terminal"]["value"]["session"]
    b = cold["terminal"]["value"]["restored"]
    final = cold["terminal"]["value"]["final"]
    assert a["phase"] == b["phase"] == "authenticated"
    assert a["accountId"] == b["accountId"] == "auth-restoration-fixture-account"
    assert (
        a["fence"]["installation"]
        == b["fence"]["installation"]
        == final["fence"]["installation"]
    )
    assert a["fence"]["generation"] == b["fence"]["generation"]
    assert a["fence"]["bootId"] != b["fence"]["bootId"]
    assert a["fence"]["realmId"] != b["fence"]["realmId"]
    assert b["fence"]["revision"] > a["fence"]["revision"]
    for stage in stages:
        comparison = stage["terminal"]["value"]["comparison"]
        assert comparison == {"matched": True, "tokenReturnedToJavaScript": False}
    assert final["phase"] == "anonymous" and final["accountId"] is None
    return {
        "installation": a["fence"]["installation"],
        "accountId": a["accountId"],
        "generationBeforeAndAfterCold": a["fence"]["generation"],
        "authenticatedNativeComparisons": 2,
        "bearerReturnedToJavaScript": False,
        "finalPhase": final["phase"],
        "coldRevisionBeforeAndAfter": [a["fence"]["revision"], b["fence"]["revision"]],
    }
