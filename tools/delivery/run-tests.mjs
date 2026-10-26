import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { directInvocation, root } from "./catalog.mjs";

/** One reviewed list serves local and CI runs. Empty patterns fail instead of
 * silently dropping a moved suite; overlapping patterns run each file once. */
export function testFiles(base = root, registry, field = "patterns") {
  registry ??= JSON.parse(
    fs.readFileSync(
      path.join(base, "tools/delivery/test-patterns.json"),
      "utf8",
    ),
  );
  if (
    registry.schemaVersion !== 1 ||
    !Array.isArray(registry.patterns) ||
    !registry.patterns.length ||
    (registry.pythonPatterns !== undefined &&
      (!Array.isArray(registry.pythonPatterns) ||
        !registry.pythonPatterns.length))
  )
    throw Error("Invalid SDK regression registry");
  if (!["patterns", "pythonPatterns"].includes(field))
    throw Error("Unknown test registry field: " + field);
  const files = new Set();
  for (const pattern of registry[field] ?? []) {
    if (
      typeof pattern !== "string" ||
      path.isAbsolute(pattern) ||
      pattern.split("/").includes("..")
    )
      throw Error("Test pattern must remain inside the repository");
    const matches = [...fs.globSync(pattern, { cwd: base })];
    if (!matches.length)
      throw Error("Test pattern matched no files: " + pattern);
    for (const match of matches) {
      const file = path.join(base, match);
      if (
        !fs.lstatSync(file).isFile() ||
        fs.lstatSync(file).isSymbolicLink() ||
        !fs.realpathSync(file).startsWith(fs.realpathSync(base) + path.sep)
      )
        throw Error("Test input must be a regular repository file: " + match);
      files.add(match);
    }
  }
  return [...files].sort();
}

function xml(value) {
  return String(value)
    .replace(
      /[&<>"']/g,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[character],
    )
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}

export function pythonReportPath(junit) {
  return junit.endsWith(".xml")
    ? junit.slice(0, -4) + ".python.xml"
    : junit + ".python.xml";
}

export function runTests(
  args = process.argv.slice(2),
  {
    base = root,
    registry,
    env = process.env,
    log = console.log,
    nodeStdio = "inherit",
  } = {},
) {
  if (Number(process.versions.node.split(".")[0]) !== 24)
    throw Error("SDK regressions require the locked Node 24 runtime");
  let junit;
  if (args.length) {
    if (args.length !== 2 || args[0] !== "--junit" || !args[1])
      throw Error("Usage: run-tests.mjs [--junit REPORT.xml]");
    junit = path.resolve(env.FOUNDATION_TEST_JUNIT || args[1]);
    fs.mkdirSync(path.dirname(junit), { recursive: true });
  }
  const files = testFiles(base, registry);
  // Resolve both lists before executing either segment: stale globs fail closed.
  const pythonFiles = testFiles(base, registry, "pythonPatterns");
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-concurrency=4",
      ...(junit
        ? ["--test-reporter=junit", "--test-reporter-destination=" + junit]
        : []),
      ...files,
    ],
    { cwd: base, env, stdio: nodeStdio },
  );
  if (result.error) log(result.error.message);
  const pythonResults = pythonFiles.map((file) => {
    const started = performance.now();
    const execution = spawnSync(
      env.FOUNDATION_TEST_PYTHON || "python3",
      [file],
      {
        cwd: base,
        env,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    const output = [
      execution.stdout,
      execution.stderr,
      execution.error?.message,
    ]
      .filter(Boolean)
      .join("\n");
    const passed = !execution.error && execution.status === 0;
    log(`Python ${passed ? "PASS" : "FAIL"}: ${file}`);
    if (output) log(output);
    return {
      file,
      passed,
      output,
      seconds: (performance.now() - started) / 1000,
    };
  });
  const failures = pythonResults.filter((entry) => !entry.passed).length;
  log(
    `Python files ${pythonFiles.length} / pass ${pythonFiles.length - failures} / fail ${failures}`,
  );
  if (junit) {
    const report = pythonReportPath(junit);
    fs.writeFileSync(
      report,
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        `<testsuites><testsuite name="python" tests="${pythonFiles.length}" failures="${failures}">` +
        pythonResults
          .map(
            ({ file, passed, output, seconds }) =>
              `<testcase classname="python" name="${xml(file)}" time="${seconds}">` +
              (passed
                ? ""
                : `<failure message="Python test process failed">${xml(output)}</failure>`) +
              `<system-out>${xml(output)}</system-out></testcase>`,
          )
          .join("") +
        "</testsuite></testsuites>\n",
    );
    log("Python JUnit: " + report);
  }
  return result.status === 0 && !result.error && failures === 0 ? 0 : 1;
}

if (directInvocation(import.meta.url)) process.exitCode = runTests();
