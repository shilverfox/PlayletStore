#!/usr/bin/env python3
"""Build test-only real RN hosts from a prior source ref and installed-Pod .a.

Run from the repository root. --output must be temporary, outside artifacts.
This reuses existing RN/Repack binaries; it is not clean-runner validation.
"""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import re
import struct

parser = argparse.ArgumentParser()
parser.add_argument(
    "--library",
    required=True,
    help="Actual final installed-Pod libFoundationNativeAppInfo.a",
)
parser.add_argument(
    "--bundle", required=True, help="One frozen AppInfo-only RN probe bundle"
)
parser.add_argument(
    "--output", required=True, help="Temporary build directory, never artifacts"
)
parser.add_argument("--report", required=True, help="JSON input/hash report")
parser.add_argument("--old-ref", default="1ffaae9c54481d6c06e9f82ff3aa4aeb1f32c942")
args = parser.parse_args()
root = Path.cwd().resolve()
work = Path(args.output).resolve()
assert not work.is_relative_to(
    root / "artifacts"
), "Temporary engineering files may not live in artifacts"
if work.exists():
    assert work.is_dir() and not any(
        work.iterdir()
    ), "--output must be absent or an empty directory"
work.mkdir(parents=True, exist_ok=True)
products = root / "artifacts/ios-derived/Build/Products/Production-iphonesimulator"
frameworks = products / "Boilerplate.app/Frameworks"
headers = root / "apps/mobile/ios/Pods/Headers/Public"
sdk = subprocess.check_output(
    ["xcrun", "--sdk", "iphonesimulator", "--show-sdk-path"], text=True
).strip()
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
calls = []


def text_section_sha(binary):
    data = binary.read_bytes()
    assert struct.unpack_from("<I", data, 0)[0] == 0xFEEDFACF
    offset = 32
    for _ in range(struct.unpack_from("<I", data, 16)[0]):
        command, size = struct.unpack_from("<II", data, offset)
        if command == 0x19:
            for n in range(struct.unpack_from("<I", data, offset + 64)[0]):
                section = offset + 72 + n * 80
                if (
                    data[section : section + 16].rstrip(b"\0") == b"__text"
                    and data[section + 16 : section + 32].rstrip(b"\0") == b"__TEXT"
                ):
                    length = struct.unpack_from("<Q", data, section + 40)[0]
                    start = struct.unpack_from("<I", data, section + 48)[0]
                    return hashlib.sha256(data[start : start + length]).hexdigest()
        offset += size
    raise AssertionError("Missing native __TEXT,__text")


def run(argv, label):
    result = subprocess.run(argv, capture_output=True, text=True)
    calls.append(
        {
            "label": label,
            "argv": argv,
            "status": result.returncode,
            "stdout": result.stdout,
            "stderr": result.stderr,
        }
    )
    if result.returncode:
        Path(args.report).write_text(
            json.dumps({"status": "FAILED", "commands": calls}, indent=2) + "\n"
        )
        raise RuntimeError(result.stderr)


old_commit = subprocess.check_output(
    ["git", "rev-parse", "--verify", args.old_ref + "^{commit}"], text=True
).strip()
old = subprocess.check_output(
    ["git", "show", old_commit + ":apps/mobile/ios/Boilerplate/FoundationAppInfo.mm"]
)
(work / "old-FoundationAppInfo.mm").write_bytes(old)
include = ["-I" + str(headers)] + [
    "-I" + str(p) for p in headers.iterdir() if p.is_dir()
]
include += ["-I" + str(root / "packages/foundation-native-app-info/ios")]
compile_base = [
    "xcrun",
    "--sdk",
    "iphonesimulator",
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fmodules",
    "-Wno-nullability-completeness",
    "-target",
    "arm64-apple-ios15.1-simulator",
    "-isysroot",
    sdk,
    "-F" + str(frameworks),
] + include
for name, source in [
    ("old", work / "old-FoundationAppInfo.mm"),
    ("host", root / "tools/runtime-acceptance/ios-app-info-host.mm"),
]:
    run(
        compile_base + ["-c", str(source), "-o", str(work / (name + ".o"))],
        "compile-" + name,
    )

dependencies = [
    products / "callstack-repack/libcallstack-repack.a",
    products / "JWTDecode/libJWTDecode.a",
    products / "SwiftyRSA/libSwiftyRSA.a",
    products / "ReactCodegen/libReactCodegen.a",
]
result_apps = {}
for variant in ["old", "new"]:
    app = work / ("thin-" + variant) / "AppInfoProbe.app"
    app.mkdir(parents=True, exist_ok=True)
    library = work / "old.o" if variant == "old" else Path(args.library).resolve()
    argv = [
        "xcrun",
        "--sdk",
        "iphonesimulator",
        "swiftc",
        "-target",
        "arm64-apple-ios15.1-simulator",
        "-sdk",
        sdk,
        str(work / "host.o"),
        str(library),
    ] + [str(p) for p in dependencies]
    argv += [
        "-Xlinker",
        "-force_load",
        "-Xlinker",
        str(dependencies[0]),
        "-F",
        str(frameworks),
    ]
    for framework in [
        "React",
        "ReactNativeDependencies",
        "hermesvm",
        "UIKit",
        "Foundation",
        "Security",
    ]:
        argv += ["-framework", framework]
    argv += [
        "-lc++",
        "-Xlinker",
        "-rpath",
        "-Xlinker",
        "@executable_path/Frameworks",
        "-o",
        str(app / "AppInfoProbe"),
    ]
    if variant == "new":
        argv += ["-Xlinker", "-force_load", "-Xlinker", str(library)]
    run(argv, "link-" + variant)
    (app / "Frameworks").mkdir(exist_ok=True)
    for source in frameworks.glob("*.framework"):
        destination = app / "Frameworks" / source.name
        if not destination.exists():
            run(
                ["cp", "-cR", str(source), str(destination)],
                "APFS-framework-" + variant,
            )
    shutil.copy2(args.bundle, app / "main.jsbundle")
    info = {
        "CFBundleIdentifier": "org.foundation.appinfo.native-upgrade",
        "CFBundleExecutable": "AppInfoProbe",
        "CFBundleName": "AppInfoProbe",
        "CFBundlePackageType": "APPL",
        "CFBundleVersion": "1",
        "CFBundleShortVersionString": "1.0",
        "MinimumOSVersion": "15.1",
        "LSRequiresIPhoneOS": True,
        "UILaunchScreen": {},
        "UIDeviceFamily": [1, 2],
    }
    (app / "Info.plist").write_bytes(plistlib.dumps(info))
    run(["codesign", "--force", "--sign", "-", str(app)], "test-only-ad-hoc-" + variant)
    symbols = subprocess.check_output(
        ["nm", str(app / "AppInfoProbe")], text=True, stderr=subprocess.DEVNULL
    )
    assert symbols.count(" S _OBJC_CLASS_$_FoundationAppInfo\n") == 1
    module_classes = re.findall(r" S _OBJC_CLASS_\$_(Foundation\w+)\n", symbols)
    assert module_classes == ["FoundationAppInfo"], module_classes
    result_apps[variant] = {
        "path": str(app),
        "nativeSHA256": sha(app / "AppInfoProbe"),
        "nativeTextSectionSHA256": text_section_sha(app / "AppInfoProbe"),
        "foundationModuleClasses": module_classes,
        "bundleSHA256": sha(app / "main.jsbundle"),
    }

report = {
    "status": "PASSED",
    "scope": "Controlled real RN/Repack test host; new capability is the actual installed-Pod library. Old source ref is not a published prior package. No Boot/session implementations or bypasses.",
    "oldSourceRef": args.old_ref,
    "oldSourceCommit": old_commit,
    "oldSourceSHA256": hashlib.sha256(old).hexdigest(),
    "installedLibrarySHA256": sha(args.library),
    "hostFixtureSHA256": sha(root / "tools/runtime-acceptance/ios-app-info-host.mm"),
    "dependencyLibrarySHA256": {str(p.relative_to(root)): sha(p) for p in dependencies},
    "apps": result_apps,
    "commands": calls,
    "cleanupRequired": "Archive final products, then delete temporary --output; retain no .o/.mm/project/cache under artifacts.",
}
Path(args.report).write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps({"status": "PASSED", "apps": result_apps}, indent=2))
