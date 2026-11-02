/** Exact production parser against a frozen pre-buffer parser; Foundation host
 * execution only, with no Session authority, persistence or device claims. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "./native-port-process.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_NATIVE_PARSER_STRING_TESTS === "1";
const frozenPath = path.join(
  import.meta.dirname,
  "fixtures/parser-before-string-buffer-v3.h",
);
const fixturePath = path.join(
  root,
  "tests/native/mobile-host/test-cases/session-payload-v3.json",
);

test(
  "actual iOS parser string buffer preserves frozen outputs, exact exceptions and shared payload vectors",
  { skip: !enabled },
  () => {
    const frozen = fs.readFileSync(frozenPath);
    assert.equal(
      createHash("sha256").update(frozen).digest("hex"),
      "5110b34413fc13d6de64cb2bc30a6d2fa95f121934ea83ee69d59eed01ef71d5",
    );
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-parser-string-"),
    );
    function run(program, args) {
      const result = spawnSync(program, args, {
        cwd: root,
        encoding: "utf8",
        timeout: 60000,
        maxBuffer: 4 * 1024 * 1024,
      });
      assert.equal(
        result.status,
        0,
        result.stderr || result.stdout || String(result.error),
      );
      return result.stdout;
    }
    try {
      const binary = path.join(work, "parser-differential");
      run("xcrun", [
        "clang++",
        "-std=c++20",
        "-O2",
        "-fobjc-arc",
        "-framework",
        "Foundation",
        path.join(import.meta.dirname, "parser-string-differential-ios.mm"),
        "-o",
        binary,
      ]);
      const result = JSON.parse(run(binary, [fixturePath]));
      const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
      assert.equal(result.status, "PASS_EXACT_PARSER_OUTCOME_DIFFERENTIAL");
      assert.equal(result.cases, 142425 + fixture.cases.length);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
