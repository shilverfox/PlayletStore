import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";

test(
  "AppInfo acceptance preflight refuses unsafe output and mismatched applications before simulator actions",
  { skip: process.platform !== "darwin" },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), "app-info-tools-"));
    try {
      const bin = path.join(work, "bin");
      mkdirSync(bin);
      const marker = path.join(work, "unexpected-xcrun");
      const fake = path.join(bin, "xcrun");
      writeFileSync(fake, `#!/bin/sh\ntouch '${marker}'\nexit 91\n`);
      chmodSync(fake, 0o755);
      const env = { ...process.env, PATH: bin + ":" + process.env.PATH };
      const nonempty = path.join(work, "nonempty");
      mkdirSync(nonempty);
      writeFileSync(path.join(nonempty, "sentinel"), "preserve");
      const nondirectory = path.join(work, "file");
      writeFileSync(nondirectory, "preserve-file");
      for (const output of [nonempty, nondirectory]) {
        const p = spawnSync(
          "python3",
          [
            "tools/runtime-acceptance/build-ios-app-info-probes.py",
            "--library",
            "unused.a",
            "--bundle",
            "unused.js",
            "--output",
            output,
            "--report",
            path.join(work, "report.json"),
          ],
          { encoding: "utf8", env },
        );
        assert.notEqual(p.status, 0);
        assert.match(p.stderr, /--output must be absent or an empty directory/);
        assert(!existsSync(marker));
      }
      assert.equal(
        readFileSync(path.join(nonempty, "sentinel"), "utf8"),
        "preserve",
      );
      assert.equal(readFileSync(nondirectory, "utf8"), "preserve-file");
      function app(name, id, executable) {
        const directory = path.join(work, name);
        mkdirSync(directory);
        writeFileSync(
          path.join(directory, "Info.plist"),
          `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleExecutable</key><string>${executable}</string></dict></plist>`,
        );
        return directory;
      }
      const id = "org.foundation.appinfo.native-upgrade";
      const valid = app("valid.app", id, "AppInfoProbe");
      const wrongID = app(
        "wrong-id.app",
        "org.unrelated.application",
        "AppInfoProbe",
      );
      const wrongExecutable = app("wrong-executable.app", id, "Unrelated");
      for (const [oldApp, newApp, message] of [
        [wrongID, valid, /CFBundleIdentifier/],
        [valid, wrongExecutable, /Unexpected probe executable/],
      ]) {
        const p = spawnSync(
          process.execPath,
          [
            "tools/runtime-acceptance/ios-app-info-upgrade.mjs",
            "--device",
            "must-not-be-contacted",
            "--old-app",
            oldApp,
            "--new-app",
            newApp,
            "--output",
            path.join(work, "runtime"),
          ],
          { encoding: "utf8", env },
        );
        assert.notEqual(p.status, 0);
        assert.match(p.stderr, message);
        assert(!existsSync(marker));
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
