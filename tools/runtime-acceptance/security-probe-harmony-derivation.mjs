#!/usr/bin/env node
// Test-only audit: the Harmony copy changes only the approved symlink setup limit.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const project = process.argv[2];
assert(project && path.isAbsolute(project), "Provide a physical consumer root");
const require = createRequire(path.join(project, "package.json"));
const { parse } = require("@babel/parser");
const sharedPath = path.join(
  root,
  "tools/runtime-acceptance/security-probe.js",
);
const derivedPath = path.join(
  root,
  "tools/runtime-acceptance/security-probe.harmony-limited.js",
);
const hash = (text) => createHash("sha256").update(text).digest("hex");
const sharedText = readFileSync(sharedPath, "utf8");
const derivedText = readFileSync(derivedPath, "utf8");
assert.equal(
  hash(sharedText),
  "06ff43e0858f033631bce403764b45ce22226c2c0a8ebe1dd95711e83812f7bb",
);
const options = { sourceType: "module", plugins: ["jsx"] };
const shared = parse(sharedText, options);
const derived = parse(derivedText, options);
const walk = (node, visit) => {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
      else walk(value, visit);
    }
  }
};
const label = (node) => (node?.type === "StringLiteral" ? node.value : null);
let originalReject;
walk(shared, (node) => {
  if (
    node.type === "ExpressionStatement" &&
    node.expression.type === "AwaitExpression"
  ) {
    const call = node.expression.argument;
    if (
      call.type === "CallExpression" &&
      call.callee.name === "reject" &&
      label(call.arguments[1]) === "inspect-symlink-rejected"
    )
      originalReject = node;
  }
});
assert(originalReject, "Canonical symlink rejection exists");
let replacementCount = 0;
let inspectionCount = 0;
walk(derived, (node) => {
  if (node.type === "BlockStatement") {
    const index = node.body.findIndex(
      (statement) =>
        statement.type === "VariableDeclaration" &&
        statement.declarations[0]?.id.name === "symlinkRuntimeVerified",
    );
    if (index >= 0) {
      const condition = node.body[index + 1];
      assert.equal(condition.type, "IfStatement");
      assert.equal(condition.test.name, "symlinkRuntimeVerified");
      const text = derivedText.slice(condition.start, condition.end);
      for (const required of [
        "inspect-symlink-rejected",
        "PLATFORM_TEST_LIMIT",
        "NOT_VERIFIED",
        "13900012",
        "runtimeNegativeNotExecuted: true",
      ])
        assert(text.includes(required), required);
      node.body.splice(index, 2, originalReject);
      replacementCount++;
    }
  }
  if (
    node.type === "CallExpression" &&
    node.callee.name === "record" &&
    label(node.arguments[0]) === "inspection"
  ) {
    const value = node.arguments[1];
    assert.equal(value.type, "ObjectExpression");
    const symlink = value.properties.find(
      (property) => property.key?.name === "symlinkRejected",
    );
    assert.equal(symlink.value.name, "symlinkRuntimeVerified");
    symlink.value = { type: "BooleanLiteral", value: true };
    value.properties = value.properties.filter(
      (property) => property.key?.name !== "symlinkRuntimeVerified",
    );
    inspectionCount++;
  }
});
assert.equal(replacementCount, 1);
assert.equal(inspectionCount, 1);
const normalize = (value) => {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          ![
            "start",
            "end",
            "loc",
            "extra",
            "comments",
            "leadingComments",
            "trailingComments",
            "innerComments",
          ].includes(key),
      )
      .map(([key, child]) => [key, normalize(child)]),
  );
};
assert.deepEqual(normalize(derived), normalize(shared));
console.log(
  JSON.stringify(
    {
      status: "PASS_APPROVED_DERIVATION_ONLY",
      sharedSHA256: hash(sharedText),
      derivedSHA256: hash(derivedText),
      allOtherRuntimeAssertionsAstIdentical: true,
      runtimeExecuted: false,
      symlinkRuntimeResult: "NOT_VERIFIED_WHEN_NATIVE_SETUP_RETURNS_13900012",
    },
    null,
    2,
  ),
);
