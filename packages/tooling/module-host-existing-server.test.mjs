import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { createReleaseService } from "../../services/release-api/service.mjs";
import { createConfigService } from "../../services/config-api/service.mjs";
const stop = (s) =>
  new Promise((resolve) => (s.listening ? s.close(resolve) : resolve()));
const listen = (s, host = "127.0.0.1") =>
  new Promise((resolve, reject) => {
    s.once("error", reject);
    s.listen(0, host, resolve);
  });
for (const [name, factory] of [
  ["release", createReleaseService],
  ["configuration", createConfigService],
]) {
  test(`${name}: actual bound unused listener keeps exact original address and service serves HTTP on it`, async (t) => {
    const directory = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "fhs-")),
      server = http.createServer(),
      key = generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
      }).privateKey.export({ type: "pkcs8", format: "pem" });
    await listen(server);
    const before = server.address();
    const service = await factory({
      existingServer: server,
      publicOrigin: "http://127.0.0.1:" + before.port,
      allowHttp: true,
      dataDirectory: path.join(directory, "data"),
      bootstrapToken: "a".repeat(48),
      signingKeyId: "test",
      signingPrivateKey: key,
    });
    t.after(async () => {
      await service.close();
      fs.rmSync(directory, { recursive: true, force: true });
    });
    assert.equal(service.server, server);
    assert.deepEqual(server.address(), before);
    const r = await fetch("http://127.0.0.1:" + before.port + "/v1/apps", {
      headers: { Authorization: "Bearer " + "a".repeat(48) },
    });
    assert.equal(r.status, 200);
  });
  test(`${name}: foreign handlers/wrong origin/IPv6/unbound listener reject before DB creation and leave foreign handler unchanged`, async (t) => {
    const directory = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "fhs-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const key = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    }).privateKey.export({ type: "pkcs8", format: "pem" });
    for (const kind of [
      "request",
      "upgrade",
      "wrong-origin",
      "ipv6",
      "unbound",
    ]) {
      const server = http.createServer(),
        handler = () => {};
      if (kind === "request" || kind === "upgrade") server.on(kind, handler);
      if (kind !== "unbound")
        await listen(server, kind === "ipv6" ? "::1" : "127.0.0.1");
      const dataDirectory = path.join(directory, kind);
      try {
        await assert.rejects(
          async () =>
            factory({
              existingServer: server,
              publicOrigin:
                "http://127.0.0.1:" +
                (kind === "wrong-origin" ? 1 : (server.address()?.port ?? 1)),
              allowHttp: true,
              dataDirectory,
              bootstrapToken: "a".repeat(48),
              signingKeyId: "test",
              signingPrivateKey: key,
            }),
          /Existing listener/,
        );
        assert.equal(fs.existsSync(dataDirectory), false);
        if (kind === "request" || kind === "upgrade")
          assert.equal(server.listeners(kind)[0], handler);
      } finally {
        await stop(server);
      }
    }
  });
}
