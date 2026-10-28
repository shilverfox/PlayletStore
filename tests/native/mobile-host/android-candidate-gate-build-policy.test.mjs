import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { homedir, tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS === "1";
let work;
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
test(
  "actual Gradle Groovy enrollment policy block rejects partial/invalid compile inputs",
  { skip: !enabled },
  () => {
    const dist = path.join(homedir(), ".gradle/wrapper/dists");
    function find(dir) {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          const result = find(p);
          if (result) return result;
        } else if (/^groovy-\d.*\.jar$/u.test(e.name)) return path.dirname(p);
      }
    }
    const lib = find(dist);
    assert.ok(lib);
    const jars = readdirSync(lib)
      .filter((n) => n.startsWith("groovy-") && n.endsWith(".jar"))
      .map((n) => path.join(lib, n));
    const build = readFileSync(
      path.join(root, "apps/mobile/android/app/build.gradle"),
      "utf8",
    );
    const from = build.indexOf("def candidateEnabledText =");
    const to = build.indexOf("\n// production is a separate distribution boundary", from);
    assert.ok(from > 0 && to > from);
    work = mkdtempSync(path.join(tmpdir(), "native-candidate-build-policy-"));
    const script = path.join(work, "ActualBuildPolicy.groovy");
    writeFileSync(
      script,
      `import groovy.json.*\nclass GradleException extends RuntimeException {GradleException(String message){super(message)}}\nclass NativeBuildInputs {Map input;boolean hasProperty(String key){input.containsKey(key)};Object property(String key){input[key]}}\ndef project=new NativeBuildInputs(input:new JsonSlurper().parseText(args[0]))\n${build.slice(from, to)}\nprintln JsonOutput.toJson([enabled:candidateEnabledText,policy:candidatePolicyHash])\n`,
    );
    const inputs = [
      [{}, true],
      [{ foundationCandidateKeyProviderEnabled: "false" }, true],
      [
        {
          foundationCandidateKeyProviderEnabled: "true",
          foundationCandidateKeySigningPolicyHash: "a".repeat(64),
        },
        true,
      ],
      ...["", "TRUE", "0", "true\n"].map((value) => [
        { foundationCandidateKeyProviderEnabled: value },
        false,
      ]),
      [{ foundationCandidateKeyProviderEnabled: "true" }, false],
      [
        {
          foundationCandidateKeyProviderEnabled: "false",
          foundationCandidateKeySigningPolicyHash: "a".repeat(64),
        },
        false,
      ],
      ...[
        "A".repeat(64),
        "a".repeat(63),
        "a".repeat(64) + "\n",
        "a".repeat(64) + '"',
      ].map((value) => [
        {
          foundationCandidateKeyProviderEnabled: "true",
          foundationCandidateKeySigningPolicyHash: value,
        },
        false,
      ]),
    ];
    for (const [input, accepted] of inputs) {
      const result = spawnSync(
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java",
        [
          "-cp",
          jars.join(":"),
          "groovy.ui.GroovyMain",
          script,
          JSON.stringify(input),
        ],
        { encoding: "utf8", timeout: 30000 },
      );
      if (accepted) {
        assert.equal(result.status, 0, result.stderr);
        const parsed = JSON.parse(result.stdout.trim());
        assert.equal(
          parsed.enabled,
          input.foundationCandidateKeyProviderEnabled ?? "false",
        );
        assert.equal(
          parsed.policy,
          input.foundationCandidateKeySigningPolicyHash ?? "",
        );
      } else assert.notEqual(result.status, 0, JSON.stringify(input));
    }
  },
);
