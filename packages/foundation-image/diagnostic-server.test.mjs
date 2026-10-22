import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { createImageDiagnosticServer } from "./diagnostic-server.mjs";

test("real HTTP fixture exposes intact bounded PNGs, full dimensions, authorization, query variants and delayed cancellation", async () => {
  const server = await createImageDiagnosticServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const manifest = await (await fetch(`${base}/fixtures`)).json();
    const publicResponse = await fetch(`${base}/public.png`);
    const bytes = Buffer.from(await publicResponse.arrayBuffer());
    assert.equal(publicResponse.headers.get("cache-control"), "private, max-age=300");
    assert.equal(bytes.length, manifest.public.size);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      manifest.public.sha256,
    );
    assert.equal(bytes.readUInt32BE(16), 32);
    assert.equal(bytes.readUInt32BE(20), 32);
    assert.equal(
      inflateSync(bytes.subarray(41, bytes.length - 16)).length,
      32 * (1 + 32 * 4),
    );
    assert.equal((await fetch(`${base}/private.png?account=a`)).status, 403);
    assert.equal(
      (
        await fetch(`${base}/private.png?account=b`, {
          headers: { Authorization: "Bearer fixture-image-a" },
        })
      ).status,
      403,
    );
    const a = Buffer.from(
      await (
        await fetch(`${base}/private.png?account=a&variant=one`, {
          headers: { Authorization: "Bearer fixture-image-a" },
        })
      ).arrayBuffer(),
    );
    const b = Buffer.from(
      await (
        await fetch(`${base}/private.png?account=b&variant=one`, {
          headers: { Authorization: "Bearer fixture-image-b" },
        })
      ).arrayBuffer(),
    );
    const two = Buffer.from(
      await (
        await fetch(`${base}/private.png?account=b&variant=two`, {
          headers: { Authorization: "Bearer fixture-image-b" },
        })
      ).arrayBuffer(),
    );
    assert.notDeepEqual(a, b);
    assert.notDeepEqual(b, two);
    const decodedLarge = Buffer.from(
      await (await fetch(`${base}/decoded-large.png`)).arrayBuffer(),
    );
    assert.equal(
      decodedLarge.readUInt32BE(16) * decodedLarge.readUInt32BE(20),
      4_194_304,
    );
    const oversized = Buffer.from(
      await (await fetch(`${base}/oversized.png`)).arrayBuffer(),
    );
    assert.equal(
      oversized.readUInt32BE(16) * oversized.readUInt32BE(20),
      64_000_000,
    );
    assert.ok(oversized.length < 8_388_608);
    assert.equal((await fetch(`${base}/missing`)).status, 404);
    assert.equal(await (await fetch(`${base}/corrupt`)).text(), "not-an-image");
    await assert.rejects(
      fetch(`${base}/public.png?delayMs=1000`, {
        signal: AbortSignal.timeout(30),
      }),
    );
    const noStore = await fetch(`${base}/private-no-store.png?account=b`, {
      headers: { Authorization: "Bearer fixture-image-b" },
    });
    assert.equal(noStore.status, 200);
    assert.equal(noStore.headers.get("cache-control"), "no-store");
    await noStore.arrayBuffer();
    const stats = await (await fetch(`${base}/stats`)).json();
    assert.equal(stats.syntheticFixture, true);
    assert.equal(stats.privateReads, 4);
    assert.ok(stats.requests >= 9);
    assert.ok(!JSON.stringify(stats).includes("Bearer"));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
