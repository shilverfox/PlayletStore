import test from "node:test";
import assert from "node:assert/strict";
import http, { createServer } from "node:http";
import { parseHTML } from "linkedom";
import { createConsoleServer } from "./server.mjs";
import {
  fetchOpsStatus,
  fetchOpsOverview,
  renderOpsSummaryCards,
} from "./ops-hub.mjs";

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${server.address().port}`),
    );
  });

const close = (server) =>
  new Promise((resolve, reject) => {
    server.closeIdleConnections?.();
    server.close((err) => (err ? reject(err) : resolve()));
  });

test("createConsoleServer validates optional ops upstream origins strictly", () => {
  assert.throws(() =>
    createConsoleServer({ configUpstream: "http://user:pass@127.0.0.1:9501" }),
  );
  assert.throws(() =>
    createConsoleServer({ upgradeUpstream: "http://127.0.0.1:9502/extra" }),
  );
  assert.throws(() =>
    createConsoleServer({ telemetryUpstream: "ftp://127.0.0.1:9400" }),
  );
  assert.throws(() =>
    createConsoleServer({ configUpstream: "http://127.0.0.1:9501?foo=1" }),
  );
  const srv = createConsoleServer({
    configUpstream: "http://127.0.0.1:9501",
    upgradeUpstream: "https://upgrade.example.com",
    telemetryUpstream: "",
  });
  srv.close();
});

test("fetchOpsStatus retains globalThis receiver for default browser fetch", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = function (url) {
    assert.equal(this, globalThis);
    assert.equal(url, "/ops-api/status");
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        services: {
          release: true,
          config: true,
          upgrade: false,
          telemetry: true,
        },
      }),
    });
  };
  try {
    const status = await fetchOpsStatus();
    assert.deepEqual(status, {
      ok: true,
      services: {
        release: true,
        config: true,
        upgrade: false,
        telemetry: true,
      },
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("fetchOpsOverview aggregates Remote Config + Upgrade Policy + OTLP TTI/TTFF/API P95 metrics", async () => {
  const requested = [];
  const mockFetch = async (url) => {
    requested.push(url);
    if (url === "/ops-api/status") {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          services: {
            release: true,
            config: true,
            upgrade: true,
            telemetry: true,
          },
        }),
      };
    }
    if (url.startsWith("/ops-api/config/v1/remote-config")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          revision: 12,
          features: { newHome: true, fastPlayer: true },
          disabledModules: ["legacy-banner"],
        }),
      };
    }
    if (url.startsWith("/ops-api/upgrade/v1/upgrade-policy")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          policy: {
            minimumVersion: "1.2.0",
            recommendedVersion: "1.5.0",
            forceUpgrade: false,
          },
        }),
      };
    }
    if (url === "/ops-api/telemetry/v1/metrics/summary") {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          metrics: [
            { name: "app.tti_ms", p95: 410 },
            { name: "player.ttff_ms", p95: 295 },
            { name: "api.request_latency_ms", p95: 132 },
          ],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const overview = await fetchOpsOverview({
    fetchImpl: mockFetch,
    platform: "android",
    appVersion: "1.3.0",
  });

  assert.equal(overview.status.ok, true);
  assert.equal(overview.config.ok, true);
  assert.equal(overview.config.data.revision, 12);
  assert.equal(overview.upgrade.ok, true);
  assert.equal(overview.upgrade.data.policy.minimumVersion, "1.2.0");
  assert.equal(overview.telemetry.ok, true);
  assert.deepEqual(overview.telemetry.metrics, {
    ttiP95Ms: 410,
    ttffP95Ms: 295,
    apiP95Ms: 132,
  });
  assert.ok(
    requested.some((u) =>
      u.includes("platform=android&appVersion=1.3.0"),
    ),
  );
});

test("renderOpsSummaryCards renders safely via textContent with zero innerHTML XSS", () => {
  const { document } = parseHTML("<html><body></body></html>");
  globalThis.document = document;
  try {
    const cards = renderOpsSummaryCards({
      status: {
        ok: true,
        services: {
          release: true,
          config: true,
          upgrade: true,
          telemetry: true,
        },
      },
      platform: "<img src=x onerror=alert(1)>",
      appVersion: "1.0.0",
      config: {
        configured: true,
        ok: true,
        data: {
          revision: "<script>alert('xss')</script>",
          features: { a: true },
          disabledModules: ["<svg onload=alert(2)>"],
        },
        error: null,
      },
      upgrade: {
        configured: true,
        ok: true,
        data: {
          minimumVersion: "1.0.0",
          recommendedVersion: "2.0.0",
          action: "optional",
        },
        error: null,
      },
      telemetry: {
        configured: true,
        ok: true,
        data: {},
        metrics: { ttiP95Ms: 380, ttffP95Ms: 250, apiP95Ms: 120 },
        error: null,
      },
    });
    document.body.append(cards);
    assert.equal(document.querySelectorAll("script,img,svg").length, 0);
    assert.equal(document.querySelectorAll(".ops-card").length, 4);
    assert.match(document.body.textContent, /380 ms/);
    assert.match(document.body.textContent, /250 ms/);
    assert.match(document.body.textContent, /120 ms/);
    assert.match(document.body.textContent, /onerror/);
  } finally {
    delete globalThis.document;
  }
});

test("HTTP proxy: /ops-api/status hides URLs, unconfigured returns 503, traversal blocked, configured proxies cleanly", async () => {
  const configMock = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        revision: 7,
        path: req.url,
        features: { opsHub: true },
        disabledModules: [],
      }),
    );
  });
  const telemetryMock = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        path: req.url,
        ttiP95Ms: 420,
        ttffP95Ms: 310,
        apiP95Ms: 145,
      }),
    );
  });

  let consoleServer;
  try {
    const configOrigin = await listen(configMock);
    const telemetryOrigin = await listen(telemetryMock);

    consoleServer = createConsoleServer({
      target: "http://127.0.0.1:9500",
      configUpstream: configOrigin,
      telemetryUpstream: telemetryOrigin,
    });
    const consoleOrigin = await listen(consoleServer);

    // 1. /ops-api/status reports configured vs unconfigured without leaking URLs/secrets
    const statusRes = await fetch(consoleOrigin + "/ops-api/status");
    assert.equal(statusRes.status, 200);
    assert.ok(
      statusRes.headers
        .get("content-security-policy")
        .includes("script-src 'self'"),
    );
    assert.equal(statusRes.headers.get("cache-control"), "no-store");
    const statusText = await statusRes.text();
    assert.ok(!statusText.includes("127.0.0.1"));
    assert.ok(!statusText.includes("http://"));
    assert.deepEqual(JSON.parse(statusText), {
      ok: true,
      services: {
        release: true,
        config: true,
        upgrade: false,
        telemetry: true,
      },
    });

    // 2. Unconfigured /ops-api/upgrade/... and /ops-api/config/... return 503
    const unconfiguredRes = await fetch(
      consoleOrigin + "/ops-api/upgrade/v1/upgrade-policy?platform=ios",
    );
    assert.equal(unconfiguredRes.status, 503);
    assert.deepEqual(await unconfiguredRes.json(), {
      error: "upstream-not-configured",
    });

    const bareServer = createConsoleServer({ target: "http://127.0.0.1:9500" });
    try {
      const bareOrigin = await listen(bareServer);
      const unconfiguredConfigRes = await fetch(
        bareOrigin + "/ops-api/config/v1/remote-config?platform=ios",
      );
      assert.equal(unconfiguredConfigRes.status, 503);
      assert.deepEqual(await unconfiguredConfigRes.json(), {
        error: "upstream-not-configured",
      });
    } finally {
      await close(bareServer);
    }

    // 3. Protocol-relative and path traversal tricks are blocked with 400
    assert.equal(
      (await fetch(consoleOrigin + "/ops-api/config//example.com/steal"))
        .status,
      400,
    );
    assert.equal(
      (await fetch(consoleOrigin + "/ops-api/upgrade//example.com/steal"))
        .status,
      400,
    );
    const rawTraversalStatus = await new Promise((resolve, reject) => {
      const target = new URL(consoleOrigin);
      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: "/ops-api/telemetry/%2e%2e/secret",
          method: "GET",
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(rawTraversalStatus, 400);

    // 4. Configured /ops-api/config/... and /ops-api/telemetry/... proxy cleanly
    const cfgRes = await fetch(
      consoleOrigin + "/ops-api/config/v1/remote-config?platform=ios&appVersion=1.0.0",
    );
    assert.equal(cfgRes.status, 200);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.revision, 7);
    assert.equal(cfgBody.path, "/v1/remote-config?platform=ios&appVersion=1.0.0");

    const telRes = await fetch(
      consoleOrigin + "/ops-api/telemetry/v1/metrics/summary",
    );
    assert.equal(telRes.status, 200);
    const telBody = await telRes.json();
    assert.equal(telBody.ttiP95Ms, 420);
    assert.equal(telBody.path, "/v1/metrics/summary");

    // 5. End-to-end fetchOpsOverview through the real proxy
    const overview = await fetchOpsOverview({
      fetchImpl: (u, o) => fetch(consoleOrigin + u, o),
      platform: "ios",
      appVersion: "1.0.0",
    });
    assert.equal(overview.config.ok, true);
    assert.equal(overview.upgrade.configured, false);
    assert.equal(overview.telemetry.ok, true);
    assert.deepEqual(overview.telemetry.metrics, {
      ttiP95Ms: 420,
      ttffP95Ms: 310,
      apiP95Ms: 145,
    });

    // 6. ops-hub.mjs is served from static allowlist
    const jsRes = await fetch(consoleOrigin + "/ops-hub.mjs");
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get("content-type"), /text\/javascript/);
  } finally {
    if (consoleServer) await close(consoleServer);
    await close(configMock);
    await close(telemetryMock);
  }
});
