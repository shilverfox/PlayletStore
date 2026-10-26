import assert from "node:assert/strict";
import test from "node:test";
import {
  captureSessionFixtures,
  rewriteSessionFixture,
} from "./session-fixtures.mjs";

test("Session regression transformation changes imports, preserving test ports and bodies", () => {
  const source =
    'import {SessionManager} from "./src/index.ts";\nimport type {Credentials} from "./src/index.ts";\nconst unchanged = "./src/index.ts";';
  const rewritten = rewriteSessionFixture(source, "session.test.ts");
  assert.equal(rewritten.replacements, 2);
  assert.equal(
    rewritten.source,
    'import {SessionManager} from "@foundation/session";\nimport type {Credentials} from "@foundation/session";\nconst unchanged = "./src/index.ts";',
  );
});
test("Session fixture rejects unexpected source imports and computed imports", () => {
  for (const extra of [
    'import "../private.ts";',
    'import("./hidden.ts");',
    "import(name);",
  ])
    assert.throws(() =>
      rewriteSessionFixture(
        'import "./src/fenced-v2.ts";' + extra,
        "fenced-v2.test.ts",
      ),
    );
  assert.throws(
    () => rewriteSessionFixture('import "node:test";', "restoration.test.ts"),
    /no expected/,
  );
  assert.throws(() => rewriteSessionFixture("", "unknown.test.ts"), /Unknown/);
});
test("Actual three coordinator fixtures resolve only installed entries and Node test ports", () => {
  const fixtures = captureSessionFixtures();
  assert.equal(fixtures.length, 4);
  for (const fixture of fixtures.filter(
    (item) => item.name !== "delivery-contract.test.ts",
  )) {
    const rewritten = rewriteSessionFixture(fixture.source, fixture.name);
    assert.ok(rewritten.replacements > 0);
    assert.match(fixture.sha256, /^[a-f0-9]{64}$/);
  }
});
