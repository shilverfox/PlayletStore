import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { root } from "./catalog.mjs";
import { sourceImports } from "./build-packages.mjs";

const entries = [
  ["packages/foundation-boot/boot.test.ts", "installed-boot.test.ts", "boot"],
  [
    "packages/foundation-release-contracts/contracts.test.ts",
    "installed-release-contracts.test.ts",
    "contracts",
  ],
];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function bootDeliveryEnabled(archives) {
  const count = ["@foundation/boot", "@foundation/release-contracts"].filter(
    (name) => archives.some((item) => item.name === name),
  ).length;
  if (count === 1) throw Error("Boot delivery requires both public packages");
  return count === 2;
}

/** The original Boot test binding is an explicit JS port, not a native ledger. */
export function rewriteBootFixture(source, family) {
  if (!["boot", "contracts"].includes(family))
    throw Error("Unknown Boot fixture family");
  const { ast, items } = sourceImports(source);
  const edits = [];
  for (const item of items) {
    if (family === "boot" && item.text === "./src/index.ts")
      edits.push({
        start: item.getStart(ast),
        end: item.end,
        from: item.text,
        to: "@foundation/boot",
      });
    else if (
      !item.text.startsWith("node:") &&
      ![
        "@foundation/release-contracts",
        "@foundation/release-contracts/validation",
      ].includes(item.text)
    )
      throw Error("Unmapped Boot fixture import: " + item.text);
  }
  if (family === "boot" && !edits.length)
    throw Error("Boot fixture has no original product import");
  const original = source;
  for (const edit of [...edits].reverse())
    source =
      source.slice(0, edit.start) +
      JSON.stringify(edit.to) +
      source.slice(edit.end);
  // Every byte outside the parser-selected import literal spans is retained.
  const unchangedChunks = [];
  let cursor = 0;
  for (const edit of edits) {
    unchangedChunks.push(original.slice(cursor, edit.start));
    cursor = edit.end;
  }
  unchangedChunks.push(original.slice(cursor));
  return {
    source,
    edits,
    unchangedOutsideImportsSHA256: hash(unchangedChunks.join("")),
  };
}

export function captureBootFixtures(base = root) {
  return entries.map(([sourcePath, destination, family]) => {
    const bytes = fs.readFileSync(path.join(base, sourcePath));
    const source = bytes.toString("utf8");
    if (!Buffer.from(source).equals(bytes))
      throw Error("Boot fixture is not lossless UTF8");
    return {
      sourcePath,
      destination,
      family,
      source,
      bytes: bytes.length,
      sha256: hash(bytes),
    };
  });
}

export function verifyBootFixturesUnchanged(fixtures, base = root) {
  for (const fixture of fixtures) {
    const actual = fs.readFileSync(path.join(base, fixture.sourcePath));
    if (
      actual.length !== fixture.bytes ||
      hash(actual) !== fixture.sha256 ||
      !actual.equals(Buffer.from(fixture.source))
    )
      throw Error("Boot fixture source changed: " + fixture.sourcePath);
  }
  return true;
}

export function stageBootFixtures(consumer, fixtures) {
  const regressionFiles = [],
    inputs = {},
    transformations = {};
  for (const fixture of fixtures) {
    if (
      Buffer.byteLength(fixture.source) !== fixture.bytes ||
      hash(fixture.source) !== fixture.sha256
    )
      throw Error("Captured Boot fixture integrity differs");
    const result = rewriteBootFixture(fixture.source, fixture.family);
    const target = path.join(consumer, fixture.destination);
    fs.writeFileSync(target, result.source);
    regressionFiles.push(target);
    inputs[fixture.sourcePath] = fixture.sha256;
    transformations[fixture.sourcePath] = {
      destination: fixture.destination,
      originalSHA256: fixture.sha256,
      originalBytes: fixture.bytes,
      originalUTF8: fixture.source,
      stagedSHA256: hash(result.source),
      importEdits: result.edits,
      unchangedOutsideImportsSHA256: result.unchangedOutsideImportsSHA256,
      testPort:
        fixture.family === "boot"
          ? "Explicit JS NativeBootBinding; no native/OS claim"
          : null,
    };
  }
  return { regressionFiles, inputs, transformations };
}

export const bootDeclarationFixture =
  "\n" +
  "import {createNativeBoot, BootError, type NativeBootBinding, type BootState, type ReleaseAttempt} from " +
  '"@foundation/boot";\n' +
  "import {ReleaseError, validateHealthCommit, type HealthCommit, type HealthCommitAuthority, type LaunchTicket, " +
  'type PolicyCancellation, type PolicyCancellationAuthority} from "@foundation/release-contracts";\n' +
  'import {ReleaseError as ValidationError, object, fail} from "@foundation/release-contracts/validation";\n' +
  "export function bootPublicTypes(binding: NativeBootBinding, ticket: LaunchTicket, proof: HealthCommit, " +
  "cancellation: PolicyCancellation) {\n" +
  " const boot=createNativeBoot(binding); const health: " +
  "HealthCommitAuthority=boot.healthAuthority(proof.scopeKey); const policy: " +
  "PolicyCancellationAuthority=boot.policyAuthority(cancellation.scopeKey);\n" +
  " const state: Promise<BootState>=boot.attach(); const attempt: ReleaseAttempt=ticket;\n" +
  ' const native11=[binding.getState(),binding.markHostReady("boot"),binding.beginRelease("boot","release","id",' +
  '1),binding.markRelease("boot","release","id",1,true),binding.beginReleaseScoped?.("boot","release","id",1,' +
  '"scope"),binding.cancelRelease?.("boot","release","id",1),binding.getPolicyCancellation?.("boot","scope"),' +
  'binding.ackPolicyCancellation?.("boot","scope","release","id",1,"old"),binding.prepareReleaseHealth?.("boot",' +
  '"release","id",1,"scope"),binding.getReleaseHealth?.("boot","scope"),binding.ackReleaseHealth?.("boot","scope",' +
  '"release","id",1,"old")];\n' +
  " // @ts-expect-error Health preparation retains the full LaunchTicket contract.\n" +
  ' void health.prepare({id:"id",releaseId:"release",generation:1});\n' +
  " return {state,attempt,native11,host:boot.markHostReady(),begin:boot.beginRelease(ticket)," +
  "mark:boot.markRelease(ticket,true),scoped:boot.beginReleaseScoped(ticket,proof.scopeKey)," +
  "cancel:boot.cancelRelease(ticket),prepare:health.prepare(ticket),read:health.read(),ack:health.ack(proof)," +
  "policyRead:policy.read(),policyAck:policy.ack(cancellation),validateHealthCommit,ReleaseError,ValidationError," +
  "object,fail,BootError};\n" +
  "}\n";

export const bootIdentityFixture = `import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {ReleaseError,validateHealthCommit} from "@foundation/release-contracts";
import {ReleaseError as ValidationError,fail} from "@foundation/release-contracts/validation";
test("installed Boot resolves one physical release-contracts and error identity",()=>{
 const bootRequire=createRequire(import.meta.resolve("@foundation/boot"));
 assert.equal(bootRequire.resolve("@foundation/release-contracts"),fileURLToPath(import.meta.resolve("@foundation/release-contracts")));
 assert.strictEqual(ReleaseError,ValidationError);
 assert.throws(()=>fail("same-error"),error=>error instanceof ReleaseError&&error.code==="same-error");
 assert.throws(()=>validateHealthCommit({}),error=>error instanceof ValidationError&&error.code==="invalid-schema");
});
`;
