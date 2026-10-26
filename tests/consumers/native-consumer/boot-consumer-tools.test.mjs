import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

test("actual consumer observer accepts FQ/import-short registration and excludes comments, strings and unbound short names", () => {
  const tool = path.join(import.meta.dirname, "boot-installed-consumer.py");
  const r = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import importlib.util,sys
spec=importlib.util.spec_from_file_location('boot_consumer',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
cases=[
 ('new org.foundation.boot.FoundationBootPackage()',1),
 ('import org.foundation.boot.FoundationBootPackage; new FoundationBootPackage ()',1),
 ('new FoundationBootPackage()',0),
 ('new other.namespace.FoundationBootPackage()',0),
 ('import other.namespace.FoundationBootPackage; new FoundationBootPackage()',0),
 ('// new org.foundation.boot.FoundationBootPackage()\\n/* new org.foundation.boot.FoundationBootPackage() */',0),
 ('String value="new org.foundation.boot.FoundationBootPackage()";',0),
 ('new org.foundation.boot.FoundationBootPackage();new org.foundation.boot.FoundationBootPackage()',2),
 ('import org.foundation.boot.FoundationBootPackage;new FoundationBootPackage(unsafe)',0),
]
for source,expected in cases: assert m.registered_boot_count(source)==expected,(source,expected)
print('PASS nine portable actual-observer cases')
`,
      tool,
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^PASS nine/);
});
