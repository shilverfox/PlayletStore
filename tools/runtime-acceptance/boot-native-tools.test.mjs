import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
test("Boot runtime driver refuses device work without explicit execute", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      path.join(import.meta.dirname, "boot-native-runtime.py"),
      "--build",
      "/does-not-exist",
      "--output",
      "/does-not-exist",
      "--platform",
      "android",
      "--mode",
      "external",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /No devices touched by default/);
});
test("Boot observer requires one complete exact-token realm and eleven real-call rows", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import sys,copy
sys.path.insert(0,${JSON.stringify(import.meta.dirname)})
from build_boot_probe_support import checked_stage_rows
names=['getState','markHostReady','beginRelease','markRelease','beginReleaseScoped','cancelRelease','getPolicyCancellation','ackPolicyCancellation','prepareReleaseHealth','getReleaseHealth','ackReleaseHealth']
control={'phase':'external-first','stageToken':'owned-token'}
base={'realm':'one','hermes':True,**control}
rows=[{**base,'ordinal':i+1,'kind':'native-call','value':{'name':n}} for i,n in enumerate(names)]
rows.append({**base,'ordinal':12,'kind':'completed','value':{'state':{'recoveryRequired':False,'hostFailures':0,'hostPending':False,'blockedReleaseIds':['r-'+'1'*64]}}})
assert checked_stage_rows(rows,control) is rows[-1]
def rejected(value):
 try: checked_stage_rows(value,control)
 except AssertionError: return
 raise AssertionError('observer accepted invalid evidence')
bad=copy.deepcopy(rows);bad[0]['stageToken']='another';rejected(bad)
bad=copy.deepcopy(rows);bad[0]['realm']='another';rejected(bad)
bad=copy.deepcopy(rows);bad[0]['hermes']=False;rejected(bad)
bad=copy.deepcopy(rows);bad[0]['ordinal']=2;rejected(bad)
bad=copy.deepcopy(rows);bad[0]['value']['name']='invented';rejected(bad)
bad=copy.deepcopy(rows);bad[-1]['value']['state']['hostPending']=True;rejected(bad)
bad=copy.deepcopy(rows);bad[-1]['kind']='failed';rejected(bad)
print('8 portable observer cases; no OS/ledger model')
`,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
test("Boot APK identity rejection occurs before signer or device mutation", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import sys,pathlib
from unittest.mock import patch
from types import SimpleNamespace
sys.path.insert(0,${JSON.stringify(import.meta.dirname)})
from build_boot_probe_support import product_identity
source={'originalProducts':{'external-android':{'path':'arbitrary.apk','sha256':'not-used'}}}
calls=[]
def wrong(*args,**kwargs):
 calls.append(args[0]);return SimpleNamespace(returncode=0,stdout='com.someone.else\\n',stderr='')
with patch('subprocess.run',wrong):
 try: product_identity(pathlib.Path('/owned'),source,'android','external','org.example.nativebootconsumer',{})
 except AssertionError: pass
 else: raise AssertionError('wrong APK accepted')
assert len(calls)==1 and 'apkanalyzer' in str(calls[0][0])
print('Wrong APK rejected using offline inspector; no adb invoked')
`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
