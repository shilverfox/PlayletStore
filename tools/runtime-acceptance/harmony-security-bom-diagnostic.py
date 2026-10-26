#!/usr/bin/env python3
"""Native-only BOM codec diagnostic; original Security HAR remains byte exact."""
import argparse, hashlib, http.server, json, pathlib, signal, subprocess, threading, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
APP = "org.foundation.securityconsumer"
TARGET = "127.0.0.1:12084"
PORT = 38074
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
CODEC_PROVIDER = """// TEST ONLY: diagnostic adapter, no HUKS implementation copied.
import { FoundationSecurity } from '@foundation/native-security';
import { FoundationFilesPackage } from '@foundation/native-files';
import { FoundationConnectivityPackage } from '@foundation/connectivity';
import { RNPackageContext, RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import util from '@ohos.util';
interface CodecObservation { mode: string; value: string; codes: number[]; before: number[]; after: number[]; }
interface ReadObservation { actual: string | null; nativeLength: number; nativeCodes: number[]; codecs: CodecObservation[]; }
function codes(value: string): number[] { const result: number[] = []; for (let i = 0; i < value.length; i++) result.push(value.charCodeAt(i)); return result; }
function codec(mode: string): CodecObservation {
  const bytes = mode.startsWith('bom-') ? new Uint8Array([1,239,187,191,228,184,173,230,150,135,0,120]) : new Uint8Array([1,108,101,102,116,0,114,105,103,104,116]);
  const before = Array.from(bytes);
  const input = mode === 'old-slice' ? bytes.slice(1) : bytes.subarray(1);
  const decoder = mode === 'bom-modern-keep' ? new util.TextDecoder('utf-8', { fatal: true, ignoreBOM: true }) : new util.TextDecoder('utf-8', { fatal: true });
  const value = (mode === 'new-view' || mode.startsWith('bom-modern')) ? decoder.decodeToString(input) : decoder.decodeWithStream(input);
  return {mode, value, codes: codes(value), before, after: Array.from(bytes)};
}
class SecurityCodecDiagnostic extends FoundationSecurity {
  override async read(namespace: string, key: string): Promise<string | null> {
    const actual = await super.read(namespace, key);
    const report: ReadObservation = {actual, nativeLength: actual === null ? -1 : actual.length,
      nativeCodes: actual === null ? [] : codes(actual), codecs: [codec('old-view'),codec('old-slice'),codec('new-view'),codec('bom-old'),codec('bom-modern-default'),codec('bom-modern-keep')]};
    return JSON.stringify(report);
  }
}
class CodecDiagnosticPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>().set('FoundationSecurity', (ctx: UITurboModuleContext) => new SecurityCodecDiagnostic(ctx));
  }
}
export function getRNOHPackages(ctx: RNPackageContext): RNOHPackage[] {
  return [new FoundationConnectivityPackage(ctx),new FoundationFilesPackage(ctx),new CodecDiagnosticPackage(ctx)];
}
"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--work", type=pathlib.Path, required=True)
    p.add_argument("--prior", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    a = p.parse_args()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    work = a.work.resolve()
    commands = []
    rows = []
    emu = server = None
    reverse = False
    started = False

    def save(n, v):
        (out / n).write_text(json.dumps(v, indent=2) + "\n")

    def run(n, argv, cwd=None, env=None, check=True, timeout=40):
        began = time.time()
        r = subprocess.run(
            list(map(str, argv)),
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        (out / (n + ".log")).write_text(r.stdout + "\nSTDERR:\n" + r.stderr)
        commands.append(
            dict(
                name=n,
                argv=list(map(str, argv)),
                cwd=str(cwd) if cwd else None,
                exitCode=r.returncode,
                startedAtUnix=began,
            )
        )
        save("commands.json", commands)
        if r.returncode and check:
            raise RuntimeError(n + " failed")
        return r.stdout

    def d(n, *args, **kwargs):
        return run(n, [HDC, "-t", TARGET, *args], **kwargs)

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            row = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            row["hostReceivedAtUnix"] = time.time()
            rows.append(row)
            save("records.json", rows)
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    try:
        import os
        from importlib.machinery import SourceFileLoader

        builder = SourceFileLoader(
            "securitybuild",
            str(ROOT / "tools/runtime-acceptance/harmony-security-build.py"),
        ).load_module()
        prepared = json.loads((work / "prepared.json").read_text())
        app = work / "SecurityConsumer"
        host = work / "LegacyNative"
        cfg = json.loads((a.prior / "legacy-write-config.json").read_text())
        namespace = "diag-" + str(time.time_ns())
        values = [
            "abc",
            "Unicode 中文 🔐",
            "left\0right",
            "legacy 🔐 中文\0record",
            "\ufeff中文\0x",
        ]
        tests = [
            dict(
                key="v" + str(i),
                value=v,
                expectedSha256=hashlib.sha256(v.encode()).hexdigest(),
                prefixSha256=hashlib.sha256(v.split("\0")[0].encode()).hexdigest(),
            )
            for i, v in enumerate(values)
        ]
        config = dict(
            namespace=namespace,
            priorNamespace=cfg["namespace"],
            tests=tests,
            scope=hashlib.sha256(namespace.encode()).hexdigest(),
            endpoint="http://127.0.0.1:" + str(PORT),
        )
        source = """import React,{useEffect,useState} from 'react';import{AppRegistry,NativeModules,ScrollView,Text}from'react-native';
const c=CONFIG;const repr=v=>({type:typeof v,length:v?.length,codePoints:typeof v==='string'?Array.from(v).map(s=>s.codePointAt(0)):null,utf16:typeof v==='string'?Array.from({length:v.length},(_,i)=>v.charCodeAt(i)):null});
function App(){const[state,setState]=useState({starting:true});useEffect(()=>{let ordinal=0;const rec=async(kind,value)=>{const r={kind,value,ordinal:++ordinal,timestamp:Date.now()};setState(r);await fetch(c.endpoint+'/records',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(r)})};(async()=>{const n=NativeModules.FoundationSecurity;await rec('started',{hermes:!!globalThis.HermesInternal});for(const test of c.tests){await n.write(c.namespace,test.key,test.value);const actual=await n.read(c.namespace,test.key);await rec('roundtrip',{key:test.key,expected:repr(test.value),actual:repr(actual),equal:actual===test.value,nativeInputSha256:await n.sha256(test.value),nodeExpectedSha256:test.expectedSha256,nodeNulPrefixSha256:test.prefixSha256,returnedNativeSha256:typeof actual==='string'?await n.sha256(actual):null});}const prior=await n.read(c.priorNamespace,'compat');await rec('prior-record',{actual:repr(prior)});const tag=await n.seal(c.scope,'prefix\\u0000a');await rec('integrity',{valid:await n.verifySeal(c.scope,'prefix\\u0000a',tag),differentAfterNul:await n.verifySeal(c.scope,'prefix\\u0000b',tag),entirelyDifferent:await n.verifySeal(c.scope,'tampered',tag),tag});await rec('complete',{});})().catch(async e=>{await rec('error',{message:String(e),code:e.code})})},[]);return <ScrollView contentContainerStyle={{padding:24,paddingTop:64}}><Text>Old native Security diagnostics</Text><Text selectable>{JSON.stringify(state,null,2)}</Text></ScrollView>};AppRegistry.registerComponent('SecurityConsumer',()=>App);
""".replace(
            "CONFIG", json.dumps(config, ensure_ascii=False)
        )
        provider = host / "harmony/entry/src/main/ets/PackageProvider.ets"
        originalProvider = provider.read_bytes()
        provider.write_text(CODEC_PROVIDER)
        save(
            "native-adapter.json",
            dict(
                testOnly=True,
                originalSHA256=hashlib.sha256(originalProvider).hexdigest(),
                diagnosticSHA256=sha(provider),
                securityHARUnchanged=True,
                methodMapUnchanged=True,
            ),
        )
        source = source.replace(
            "const actual=await n.read(c.namespace,test.key);",
            "const nativeReadDiagnostics=JSON.parse(await n.read(c.namespace,test.key));const actual=nativeReadDiagnostics.actual;await rec('native-before-bridge',nativeReadDiagnostics);",
        ).replace(
            "const prior=await n.read(c.priorNamespace,'compat');",
            "const priorDiagnostics=JSON.parse(await n.read(c.priorNamespace,'compat'));const prior=priorDiagnostics.actual;await rec('prior-native-before-bridge',priorDiagnostics);",
        )
        entry = app / "entry.codec-diagnostic.js"
        entry.write_text(source)
        save("fixture-config.json", config)
        inputs = [
            pathlib.Path(__file__).resolve(),
            provider,
            entry,
            work / "inputs/legacy-security.har",
            work / "inputs/native-files.har",
            work / "inputs/react_native_openharmony.har",
        ]
        save(
            "execution-inputs.json", [dict(file=str(p), sha256=sha(p)) for p in inputs]
        )
        env = dict(os.environ, PATH=str(NODE.parent) + ":" + os.environ["PATH"])
        raw = host / "harmony/entry/src/main/resources/rawfile"
        run(
            "bundle",
            [
                NODE,
                app / "node_modules/react-native/cli.js",
                "bundle-harmony",
                "--config",
                "metro.acceptance.cjs",
                "--entry-file",
                entry,
                "--dev",
                "false",
                "--bundle-output",
                raw / "bundle.harmony.js",
                "--sourcemap-output",
                out / "bundle.map",
                "--assets-dest",
                raw / "assets",
            ],
            app,
            env,
            timeout=120,
        )
        run(
            "hap-build",
            [
                DE / "tools/node/bin/node",
                DE / "tools/hvigor/bin/hvigorw.js",
                "--mode",
                "module",
                "-p",
                "product=default",
                "-p",
                "module=entry@default",
                "-p",
                "buildMode=release",
                "assembleHap",
                "--no-daemon",
            ],
            host / "harmony",
            builder.native_env(),
            timeout=180,
        )
        current = builder.snapshot(host)
        expected = prepared["snapshots"]["legacy"]
        assert [k for k in current if current[k] != expected.get(k)] == [
            "harmony/entry/src/main/ets/PackageProvider.ets"
        ]
        hap = out / "legacy-codec-diagnostic-unsigned.hap"
        hap.write_bytes(
            (
                host
                / "harmony/entry/build/default/outputs/default/entry-default-unsigned.hap"
            ).read_bytes()
        )
        save(
            "product.json",
            dict(
                hap=str(hap),
                sha256=sha(hap),
                nativeUnchanged=False,
                testOnlyCodecAdapter=True,
                securityHARUnchanged=True,
            ),
        )
        targets = run("targets-before", [HDC, "list", "targets"])
        assert TARGET not in targets
        server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        argv = [
            EMU,
            "-start",
            "Foundation_H18_API23_R1",
            "-instancePath",
            OWNED / "instances",
            "-imageRoot",
            OWNED / "images",
            "-hdcPort",
            "12084",
            "-bootmode",
            "coldboot",
        ]
        with (out / "emulator.log").open("w") as log:
            emu = subprocess.Popen(
                list(map(str, argv)),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        started = True
        save("boot.json", dict(pid=emu.pid, argv=list(map(str, argv))))
        for attempt in range(45):
            if TARGET in run(
                "targets-" + str(attempt), [HDC, "list", "targets"], check=False
            ):
                break
            time.sleep(2)
        else:
            raise RuntimeError("offline")
        present = d("bundle-before", "shell", "bm", "dump", "-n", APP)
        assert APP in present
        d("install", "install", hap, timeout=60)
        d("reverse", "rport", "tcp:" + str(PORT), "tcp:" + str(PORT))
        reverse = True
        d("start", "shell", "aa", "start", "-a", "EntryAbility", "-b", APP)
        end = time.time() + 60
        while time.time() < end and not any(
            r["kind"] in ["complete", "error"] for r in rows
        ):
            time.sleep(0.2)
        pid = d("pid", "shell", "pidof", APP).strip()
        d("hilog", "shell", "hilog", "-x", "-P", pid, check=False)
        remote = "/data/local/tmp/security-diagnostic.jpeg"
        d("screenshot", "shell", "uitest", "screenCap", "-p", remote)
        d("screen-recv", "file", "recv", remote, out / "screen.jpeg")
        d(
            "test-envelope-inventory",
            "shell",
            "ls -l /data/app/el2/100/base/" + APP + "/files/foundation-secure",
            check=False,
        )
        save(
            "verification.json",
            dict(
                status="DIAGNOSTIC_OBSERVATION_ONLY",
                sameInstalledApp=True,
                namespace=namespace,
                oldNativeHarSHA256=sha(work / "inputs/legacy-security.har"),
                rows=rows,
                productionSourceModified=False,
                testOnlyNativeCodecAdapter=True,
            ),
        )
        assert all(
            sha(row["file"]) == row["sha256"]
            for row in json.loads((out / "execution-inputs.json").read_text())
        )
    except Exception as e:
        save("failure.json", dict(type=type(e).__name__, error=str(e)))
        raise
    finally:
        if started:
            d("cleanup-stop", "shell", "aa", "force-stop", APP, check=False)
            if reverse:
                d(
                    "cleanup-reverse",
                    "fport",
                    "rm",
                    "tcp:" + str(PORT) + " tcp:" + str(PORT),
                    check=False,
                )
            if emu.poll() is None:
                emu.send_signal(signal.SIGTERM)
                try:
                    emu.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    pass
            after = run("targets-after", [HDC, "list", "targets"], check=False)
            save(
                "cleanup.json",
                dict(
                    launcherExitCode=emu.poll(),
                    ownedTargetOffline=TARGET not in after,
                    dataDeleted=False,
                    instancePreserved=True,
                ),
            )
        if server:
            server.shutdown()
            server.server_close()
        if "originalProvider" in locals():
            provider.write_bytes(originalProvider)
        paths = [p for p in out.rglob("*") if p.is_file() and p.name != "SHA256SUMS"]
        (out / "SHA256SUMS").write_text(
            "".join(
                sha(p) + "  " + str(p.relative_to(out)) + "\n" for p in sorted(paths)
            )
        )


if __name__ == "__main__":
    main()
