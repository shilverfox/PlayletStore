import { beforeNativeFormatting } from "../../tools/native-format/preservation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const android = beforeNativeFormatting(
  "FoundationConnectivityPackage.kt",
  readFileSync(
    new URL(
      "./android/src/main/java/org/foundation/connectivity/FoundationConnectivityPackage.kt",
      import.meta.url,
    ),
    "utf8",
  ),
);
const ios = beforeNativeFormatting(
  "FoundationConnectivity.mm",
  readFileSync(
    new URL("./ios/FoundationConnectivity.mm", import.meta.url),
    "utf8",
  ),
);
test("native source contract: missing capabilities/query failure cannot retain connected", () => {
  assert.match(android, /@Synchronized private fun refresh/);
  assert.match(
    android,
    /current!=network \|\| \(network!=null && caps==null\)\)update\(null,true\)/,
  );
  assert.match(android, /catch\(_:[A-Za-z]+\)\{update\(null,true\)\}/);
  assert.match(android, /connected=if\(unknown\)"unknown"/);
  assert.match(android, /validated=if\(unknown\)"unknown"/);
  assert.ok(
    android.indexOf("val current=manager.activeNetwork") >
      android.indexOf("manager.getNetworkCapabilities(network)"),
  );
});
test("native source contract: closed fence precedes unregister and super is unconditional", () => {
  const destroy = android.slice(
    android.indexOf("@Synchronized override fun invalidate"),
  );
  assert.ok(
    destroy.indexOf("closed=true") <
      destroy.indexOf("unregisterNetworkCallback"),
  );
  assert.match(destroy, /finally\{registered=false;super.invalidate\(\)\}/);
  assert.match(
    ios,
    /BOOL unknown=status!=nw_path_status_satisfied&&status!=nw_path_status_unsatisfied/,
  );
  assert.match(ios, /@"connection":unknown\?@"unknown"/);
});
