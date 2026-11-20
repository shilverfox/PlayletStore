import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../..");
const formatPy = path.join(root, "tools/native-format/format.py");

function runPython(script, env = process.env) {
  return spawnSync("python3", ["-c", script], {
    cwd: root,
    env,
    encoding: "utf8",
  });
}

test("scope validation accepts registered TOOL_FIXTURES files despite tests/ ancestor while enforcing relative exclusions", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "native-format-scope-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const writeSource = (relative, content = "int ok(void) { return 0; }\n") => {
    const file = path.join(tmp, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };

  const longLine = `const char *longLine = "${"a".repeat(410)}";\n`;
  const fixtureRel = "tests/consumers/native-consumer/session-runtime-fixture";

  writeSource(`${fixtureRel}/SessionRuntimeHost.mm`, longLine);
  writeSource(`${fixtureRel}/tests/FixtureTest.mm`, longLine);
  writeSource(`${fixtureRel}/build/Generated.mm`, longLine);
  writeSource("packages/pkg-a/ios/Prod.mm", longLine);
  writeSource("packages/pkg-a/tests/PkgTest.mm", longLine);
  writeSource("packages/pkg-a/ios/Readme.txt", "ignored\n");
  writeSource("tests/consumers/native-consumer/other/Outside.mm", longLine);
  writeSource("apps/mobile/ios/App.mm", longLine);

  const probe = `
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("native_format", ${JSON.stringify(formatPy)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

tmp = Path(${JSON.stringify(tmp)})
fixtures = tmp / ${JSON.stringify(fixtureRel)}

# Real repo fixture must pass scope validation without raising Unsupported source scope.
mod.validate_files([mod.TOOL_FIXTURES / "SessionRuntimeHost.mm"])

# Valid targets pass.
mod.validate_files([
    fixtures / "SessionRuntimeHost.mm",
    tmp / "packages/pkg-a/ios/Prod.mm",
], root=tmp, tool_fixtures=fixtures)

# >400-line scanner respects relative exclusions in both packages and TOOL_FIXTURES.
assert sorted(mod.collect_long_files(root=tmp, tool_fixtures=fixtures)) == sorted([
    "packages/pkg-a/ios/Prod.mm",
    ${JSON.stringify(`${fixtureRel}/SessionRuntimeHost.mm`)},
])

# Relative exclusions inside TOOL_FIXTURES and packages are still rejected.
for excluded in [
    fixtures / "tests/FixtureTest.mm",
    fixtures / "build/Generated.mm",
    tmp / "packages/pkg-a/tests/PkgTest.mm",
    tmp / "packages/pkg-a/ios/Readme.txt",
]:
    try:
        mod.validate_files([excluded], root=tmp, tool_fixtures=fixtures)
    except ValueError as err:
        assert "Unsupported source scope" in str(err), str(err)
    else:
        raise AssertionError(f"Expected Unsupported source scope for {excluded}")

# Files outside packages/ and TOOL_FIXTURES are rejected.
for outside in [
    tmp / "tests/consumers/native-consumer/other/Outside.mm",
    tmp / "apps/mobile/ios/App.mm",
]:
    try:
        mod.validate_files([outside], root=tmp, tool_fixtures=fixtures)
    except ValueError as err:
        assert "Only real package production/native test-fixture source files allowed" in str(err), str(err)
    else:
        raise AssertionError(f"Expected outside-scope rejection for {outside}")
`;

  const result = runPython(probe);
  assert.equal(
    result.status,
    0,
    `Python scope probe failed:\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
  );
});

test("format.py --check handles SessionRuntimeHost.mm via CLI without scope crash", (t) => {
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "native-format-bin-"));
  t.after(() => fs.rmSync(binDir, { recursive: true, force: true }));

  const clangFormatStub = path.join(binDir, "clang-format");
  fs.writeFileSync(
    clangFormatStub,
    `#!/usr/bin/env python3
import sys
if "--version" in sys.argv:
    print("clang-format stub 21.0.0")
else:
    sys.stdout.write(sys.stdin.read())
`,
    { mode: 0o755 },
  );

  const clangStub = path.join(binDir, "clang");
  fs.writeFileSync(
    clangStub,
    `#!/usr/bin/env python3
import sys
data = sys.stdin.read()
sys.stderr.write("identifier 'stub'\\tLoc=<<stdin>:1:1>\\n")
`,
    { mode: 0o755 },
  );

  const result = spawnSync(
    "python3",
    [
      formatPy,
      "--check",
      "tests/consumers/native-consumer/session-runtime-fixture/SessionRuntimeHost.mm",
    ],
    {
      cwd: root,
      env: { ...process.env, NATIVE_FORMAT_XCODE_BIN: binDir },
      encoding: "utf8",
    },
  );
  assert.equal(
    result.status,
    0,
    `format.py CLI failed:\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
  );
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    files: 1,
    changedCount: 0,
    mode: "check",
  });
});
