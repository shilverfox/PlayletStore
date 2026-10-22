import test from "node:test";
import { createPublicKey, verify } from "node:crypto";
import { canonical } from "../foundation-config/src/schema.ts";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  stat,
  rm,
  chmod,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  startUpgradeDiagnostic,
  mutateUpgradeDiagnostic,
} from "./upgrade-diagnostic-server.mjs";
test("dedicated upgrade diagnostic preserves trusted key/history across restart, scoped reader only, candidate catalog only", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "upgrade-diagnostic-"),
  );
  let service;
  const options = {
    directory,
    apiPort: 0,
    provisionPort: 0,
    installations: {
      android: { host: { runtimeId: "android:sha256:" + "a".repeat(64) } },
      ios: { host: { runtimeId: "ios:sha256:" + "b".repeat(64) } },
    },
  };
  try {
    service = await startUpgradeDiagnostic(options);
    const first = service.fixture;
    assert.equal(first.catalog.targets.length, 2);
    assert.ok(
      first.catalog.targets.every(
        (t) =>
          t.uri === "https://example.com/" && t.distribution === "internal",
      ),
    );
    const reader = await (await fetch(first.provisionUrl)).json();
    assert.equal(reader.audienceId, first.audienceId);
    assert.ok(reader.expiresAt > Date.now());
    const route =
      "/v1/apps/foundation-diagnostic/environments/development/channels/internal/upgrades";
    const headers = {
      authorization: `Bearer ${reader.token}`,
      "content-type": "application/json",
    };
    const before = await (
      await fetch(
        first.origin +
          route +
          "/current?" +
          new URLSearchParams({
            platform: "android",
            runtimeId: first.runtimeIds.android,
          }),
        { headers },
      )
    ).json();
    assert.equal(before.payload.revision, 1);
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonical(before.payload)),
        createPublicKey({
          key: Buffer.from(first.publicKeys[before.signature.keyId], "base64"),
          format: "der",
          type: "spki",
        }),
        Buffer.from(before.signature.value, "base64"),
      ),
      true,
    );
    const forbidden = await fetch(first.origin + route, {
      method: "POST",
      headers,
      body: JSON.stringify({
        platform: "android",
        runtimeId: first.runtimeIds.android,
        expectedRevision: 1,
        ttlMs: 10000,
        policy: {
          minimumVersion: "1",
          recommendedVersion: "2",
          minimumBuild: 0,
          recommendedBuild: 2,
          targetId: "diagnostic-android",
          reasonId: "compatibility",
        },
      }),
    });
    assert.equal(forbidden.status, 403);
    await mutateUpgradeDiagnostic({ directory, action: "mandatory" });
    await mutateUpgradeDiagnostic({ directory, action: "renew" });
    for (const name of ["bootstrap-token", "signing-key.pem", "access.json"])
      assert.equal(
        (await stat(path.join(directory, name))).mode & 0o777,
        0o600,
      );
    const fixtureText = await readFile(
      path.join(directory, "upgradeFixture.candidate.json"),
      "utf8",
    );
    assert.ok(!fixtureText.includes(reader.token));
    await service.close();
    service = await startUpgradeDiagnostic(options);
    assert.deepEqual(service.fixture.publicKeys, first.publicKeys);
    const renewed = await (await fetch(service.fixture.provisionUrl)).json();
    const now = await (
      await fetch(
        service.fixture.origin +
          route +
          "/current?" +
          new URLSearchParams({
            platform: "android",
            runtimeId: first.runtimeIds.android,
          }),
        { headers: { authorization: `Bearer ${renewed.token}` } },
      )
    ).json();
    assert.equal(now.payload.revision, 3);
  } finally {
    await service?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("diagnostic refuses insecure persisted signing key and never overwrites symlink candidate target", async () => {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "upgrade-diagnostic-guard-"),
  );
  let service;
  const installations = {
    android: { host: { runtimeId: "android:sha256:" + "c".repeat(64) } },
    ios: { host: { runtimeId: "ios:sha256:" + "d".repeat(64) } },
  };
  const options = { directory, installations, apiPort: 0, provisionPort: 0 };
  try {
    service = await startUpgradeDiagnostic(options);
    await service.close();
    service = undefined;
    const key = path.join(directory, "signing-key.pem");
    await chmod(key, 0o644);
    await assert.rejects(startUpgradeDiagnostic(options), /private-file/);
    await chmod(key, 0o600);
    const outside = path.join(directory, "not-fixture");
    await writeFile(outside, "untouched");
    const candidate = path.join(directory, "candidate-link");
    await symlink(outside, candidate);
    await assert.rejects(
      startUpgradeDiagnostic({ ...options, fixturePath: candidate }),
      /output-rejected/,
    );
    assert.equal(await readFile(outside, "utf8"), "untouched");
  } finally {
    await service?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
