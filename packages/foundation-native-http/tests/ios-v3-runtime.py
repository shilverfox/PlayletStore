#!/usr/bin/env python3
"""Compile production iOS transport/owner with isolated bridge/Session fixtures.

NSURLSession, the producer reducer, Keychain mode marker, filesystem and OS flight
are real. No user app/Keychain deletion, no new DerivedData, no human picker claim.
"""
import argparse
import hashlib
import http.server
import json
from pathlib import Path
import plistlib
import shlex
import subprocess
import tarfile
import tempfile
import threading
import time
import uuid

ROOT = Path(__file__).resolve().parents[3]
SIMCTL = Path(
    "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/Versions/A/Resources/bin/simctl"
)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        expected = (
            "Bearer isolated-provisioning-fixture"
            if self.path == "/control"
            else "Bearer isolated-fixture-secret"
        )
        if self.path == "/provision":
            expected = None
        if self.headers.get("Authorization") != expected:
            self.send_error(401)
            return
        data = bytes(range(256)) * 1024 if self.path == "/binary" else b"authorized"
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer isolated-fixture-secret":
            self.send_error(401)
            return
        count = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(count)
        data = json.dumps(
            {"size": len(body), "sha256": hashlib.sha256(body).hexdigest()}
        ).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--app-id", default="org.foundation.network.v3probe")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    archive = out / "network-v3-probe.app.tgz"
    if archive.exists():
        raise RuntimeError("Immutable archive exists; use a new output round.")
    http_native = ROOT / "packages/foundation-native-http/ios"
    storage = ROOT / "packages/foundation-native-storage/ios"
    session = ROOT / "packages/foundation-native-session/ios"
    fixture = ROOT / "packages/foundation-native-http/tests/fixtures/ios-v3-runtime.mm"
    sources = [
        http_native / name
        for name in [
            "FoundationNetwork.mm",
            "FoundationNetwork.h",
            "FoundationNetworkHostConfiguration.h",
            "FoundationNetworkHostConfiguration.mm",
            "FoundationNetworkSessionProviderV3.h",
            "FoundationNetworkReleaseProviderV3.h",
            "FoundationNetworkReleaseProviderV3.m",
            "FoundationNetworkLifecycleOwnerV3.h",
            "FoundationNetworkLifecycleOwnerV3Internal.h",
            "FoundationNetworkLifecycleOwnerV3.mm",
            "FoundationNetworkFenceGuard.h",
            "FoundationNetworkOwnerSnapshot.h",
        ]
    ]
    sources += [
        storage / name
        for name in [
            "ResourceSessionAuthorityV3.h",
            "ResourceSessionAuthorityV3.m",
            "FoundationResourceJsonV3.h",
            "FoundationResourceJsonV3.mm",
            "FoundationRecoverableMetadataCommit.h",
        ]
    ]
    sources += [
        session / name
        for name in [
            "FoundationSessionEmbeddedDomainReducerV3.h",
            "FoundationSessionDebugCommandsV3.h",
            "FoundationSessionLifecyclePolicyV3.h",
        ]
    ]
    sources.append(fixture)

    def hashes():
        return {
            str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sources
        }

    before = hashes()
    run_id = str(uuid.uuid4())
    server = httpserver = None
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        with tempfile.TemporaryDirectory(
            prefix="foundation-network-v3-probe-"
        ) as tmp, (out / "build.log").open("w") as log:
            work = Path(tmp)
            app = work / "NetworkV3Probe.app"
            app.mkdir()
            headers = work / "headers"
            (headers / "React").mkdir(parents=True)
            (headers / "FoundationNativeStorage").symlink_to(
                storage, target_is_directory=True
            )
            (headers / "FoundationNativeHttp").symlink_to(
                http_native, target_is_directory=True
            )
            (headers / "React/RCTBridgeModule.h").write_text(
                "#import <Foundation/Foundation.h>\ntypedef void (^RCTPromiseResolveBlock)(id);\ntypedef void (^RCTPromiseRejectBlock)(NSString *,NSString *,NSError *);\n@protocol RCTBridgeModule <NSObject>\n@end\n#define RCT_EXPORT_MODULE(x)\n#define RCT_EXPORT_METHOD(x) - (void)x\n"
            )
            (headers / "React/RCTInvalidating.h").write_text(
                "@protocol RCTInvalidating\n- (void)invalidate;\n@end\n"
            )
            (headers / "React/RCTEventEmitter.h").write_text(
                "#import <Foundation/Foundation.h>\n@interface FNNProbeModuleRegistry:NSObject\n- (id)moduleForName:(const char *)name;\n@end\n@interface RCTEventEmitter:NSObject\n@property(nonatomic, readonly) FNNProbeModuleRegistry *moduleRegistry;\n- (void)invalidate;\n- (void)sendEventWithName:(NSString *)name body:(id)body;\n@end\n"
            )
            bridge = work / "BridgeFixture.mm"
            bridge.write_text(
                "#import <React/RCTEventEmitter.h>\n@implementation FNNProbeModuleRegistry\n- (id)moduleForName:(const char *)name { @throw [NSException exceptionWithName:@\"UnusedReleaseCaller\" reason:@\"Release bridge caller is not configured by this transport fixture\" userInfo:nil]; }\n@end\n@implementation RCTEventEmitter\n- (FNNProbeModuleRegistry *)moduleRegistry { @throw [NSException exceptionWithName:@\"UnusedReleaseCaller\" reason:@\"Release bridge caller is not configured by this transport fixture\" userInfo:nil]; }\n- (void)invalidate {}\n- (void)sendEventWithName:(NSString *)name body:(id)body {}\n@end\n"
            )

            def run(cmd, timeout=120):
                log.write(shlex.join(map(str, cmd)) + "\n")
                log.flush()
                r = subprocess.run(
                    list(map(str, cmd)),
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                )
                log.write(r.stdout + r.stderr)
                log.flush()
                if r.returncode:
                    raise RuntimeError(
                        f'Command failed ({r.returncode}); see {out / "build.log"}'
                    )
                return r.stdout.strip()

            sdk = run(["xcrun", "--sdk", "iphonesimulator", "--show-sdk-path"])
            response = next(
                p
                for configuration in ("Release", "Production", "Debug")
                for p in (
                    ROOT
                    / f"artifacts/ios-derived/Build/Intermediates.noindex/Pods.build/{configuration}-iphonesimulator/FoundationNativeHttp.build/Objects-normal/arm64"
                ).glob("*common-args.resp")
                if "-std=c++" in p.read_text()
            )
            # Real SDK/toolchain flags; deliberately override React include search
            # with a tiny bridge fixture so no complete RN app link is claimed.
            common = [
                "-I" + str(headers),
                "-I" + str(http_native),
                "-I" + str(storage),
                "-I" + str(session),
                "-fobjc-arc",
                "-fblocks",
                "-std=c++20",
                "-UNS_BLOCK_ASSERTIONS",
                "-target",
                "arm64-apple-ios15.1-simulator",
                "-isysroot",
                sdk,
            ]
            objects = []
            for source in [
                http_native / "FoundationNetwork.mm",
                http_native / "FoundationNetworkLifecycleOwnerV3.mm",
                http_native / "FoundationNetworkHostConfiguration.mm",
                http_native / "FoundationNetworkReleaseProviderV3.m",
                storage / "FoundationResourceJsonV3.mm",
                storage / "ResourceSessionAuthorityV3.m",
                bridge,
                fixture,
            ]:
                obj = work / (source.name + ".o")
                run(
                    [
                        "xcrun",
                        "clang++",
                        "-x",
                        "objective-c++",
                        *common,
                        "-c",
                        source,
                        "-o",
                        obj,
                    ]
                )
                objects.append(obj)
            entitlements = work / "entitlements.plist"
            entitlements.write_bytes(
                plistlib.dumps(
                    {
                        "application-identifier": "LOCALTEST." + args.app_id,
                        "keychain-access-groups": ["LOCALTEST." + args.app_id],
                        "get-task-allow": True,
                    }
                )
            )
            run(
                [
                    "xcrun",
                    "clang++",
                    "-target",
                    "arm64-apple-ios15.1-simulator",
                    "-isysroot",
                    sdk,
                    *objects,
                    "-framework",
                    "Foundation",
                    "-framework",
                    "UIKit",
                    "-framework",
                    "Security",
                    "-framework",
                    "UniformTypeIdentifiers",
                    "-Xlinker",
                    "-sectcreate",
                    "-Xlinker",
                    "__TEXT",
                    "-Xlinker",
                    "__entitlements",
                    "-Xlinker",
                    entitlements,
                    "-o",
                    app / "NetworkV3Probe",
                ]
            )
            (app / "Info.plist").write_bytes(
                plistlib.dumps(
                    {
                        "CFBundleIdentifier": args.app_id,
                        "CFBundleName": "NetworkV3Probe",
                        "CFBundleExecutable": "NetworkV3Probe",
                        "CFBundleVersion": "1",
                        "CFBundleShortVersionString": "1.0",
                        "CFBundlePackageType": "APPL",
                        "MinimumOSVersion": "15.1",
                        "UIDeviceFamily": [1, 2],
                        "UILaunchScreen": {},
                        "NSAppTransportSecurity": {"NSAllowsArbitraryLoads": True},
                    }
                )
            )
            run(["codesign", "--force", "--sign", "-", app])
            if hashes() != before:
                raise RuntimeError(
                    "Production sources changed during compilation; no sealed report."
                )
            subprocess.run(
                [str(SIMCTL), "terminate", args.device, args.app_id],
                capture_output=True,
            )
            run([SIMCTL, "install", args.device, app])
            run(
                [
                    SIMCTL,
                    "launch",
                    args.device,
                    args.app_id,
                    "--probe-run-id",
                    run_id,
                    "--server",
                    f"http://127.0.0.1:{server.server_port}",
                ]
            )
            container = Path(
                run([SIMCTL, "get_app_container", args.device, args.app_id, "data"])
            )
            result_file = container / "Documents/network-v3-result.json"
            result = None
            deadline = time.monotonic() + 55
            while time.monotonic() < deadline:
                if result_file.exists():
                    candidate = json.loads(result_file.read_text())
                    if candidate.get("runId") == run_id:
                        result = candidate
                        break
                time.sleep(0.1)
            if result is None:
                raise RuntimeError("Native report not published for this run.")
            report = {
                "nativeResult": result,
                "sourceSHA256": before,
                "device": args.device,
                "sdk": sdk,
                "responseSHA256": hashlib.sha256(response.read_bytes()).hexdigest(),
                "scope": "Actual NSURLSession request/download/upload, production fixed reducer, Keychain mode, private transfer IO, borrowed FD/drain/physical cleanup; compiled Session authority and RN bridge fixtures, no complete Session/WAL/App upgrade or human picker acceptance",
            }
            (out / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
            if not result.get("passed"):
                raise RuntimeError(
                    f'Native probe failed; see {out / "verification.json"}'
                )
            with tarfile.open(archive, "w:gz") as package:
                package.add(app, arcname=app.name)
            (out / "archive.sha256").write_text(
                hashlib.sha256(archive.read_bytes()).hexdigest()
                + "  "
                + archive.name
                + "\n"
            )
            print(
                json.dumps({"passed": True, "report": str(out / "verification.json")})
            )
    finally:
        if server:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
