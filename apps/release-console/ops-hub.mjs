function invokeFetch(fetchImpl, url, options) {
  return fetchImpl ? fetchImpl(url, options) : globalThis.fetch(url, options);
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function kvList(entries) {
  const dl = document.createElement("dl");
  for (const [label, value] of entries) {
    const dt = el("dt", label);
    const dd = el(
      "dd",
      value === null || value === undefined || value === ""
        ? "—"
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value),
    );
    dl.append(dt, dd);
  }
  return dl;
}

async function fetchJsonWithFallback(fetchImpl, primaryUrl, fallbackUrl) {
  const res = await invokeFetch(fetchImpl, primaryUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (res.status === 404 && fallbackUrl) {
    const fallbackRes = await invokeFetch(fetchImpl, fallbackUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!fallbackRes.ok) {
      throw Error(`http-${fallbackRes.status}`);
    }
    return fallbackRes.json();
  }
  if (!res.ok) {
    throw Error(`http-${res.status}`);
  }
  return res.json();
}

export function extractTelemetryMetrics(payload) {
  if (!payload || typeof payload !== "object") {
    return { ttiP95Ms: null, ttffP95Ms: null, apiP95Ms: null };
  }
  const source =
    payload.metrics && !Array.isArray(payload.metrics)
      ? payload.metrics
      : payload.p95 && typeof payload.p95 === "object"
        ? payload.p95
        : payload;

  let ttiP95Ms =
    finiteNumber(source.ttiP95Ms) ??
    finiteNumber(source.ttiMs) ??
    finiteNumber(source.tti_p95_ms) ??
    finiteNumber(payload.tti?.p95) ??
    finiteNumber(payload.ttiP95Ms);

  let ttffP95Ms =
    finiteNumber(source.ttffP95Ms) ??
    finiteNumber(source.ttffMs) ??
    finiteNumber(source.ttff_p95_ms) ??
    finiteNumber(payload.ttff?.p95) ??
    finiteNumber(payload.ttffP95Ms);

  let apiP95Ms =
    finiteNumber(source.apiP95Ms) ??
    finiteNumber(source.apiMs) ??
    finiteNumber(source.api_p95_ms) ??
    finiteNumber(payload.api?.p95) ??
    finiteNumber(payload.apiP95Ms);

  if (Array.isArray(payload.metrics)) {
    for (const item of payload.metrics) {
      if (!item || typeof item !== "object") continue;
      const name = String(item.name ?? "").toLowerCase();
      const val =
        finiteNumber(item.p95) ??
        finiteNumber(item.p95Ms) ??
        finiteNumber(item.value);
      if (val === null) continue;
      if (ttiP95Ms === null && name.includes("tti") && !name.includes("ttff")) {
        ttiP95Ms = val;
      } else if (ttffP95Ms === null && name.includes("ttff")) {
        ttffP95Ms = val;
      } else if (apiP95Ms === null && name.includes("api")) {
        apiP95Ms = val;
      }
    }
  }

  return { ttiP95Ms, ttffP95Ms, apiP95Ms };
}

export async function fetchOpsStatus(fetchImpl) {
  const res = await invokeFetch(fetchImpl, "/ops-api/status", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw Error(`ops-status-failed:${res.status}`);
  }
  const data = await res.json();
  return {
    ok: Boolean(data?.ok),
    services: {
      release: Boolean(data?.services?.release),
      config: Boolean(data?.services?.config),
      upgrade: Boolean(data?.services?.upgrade),
      telemetry: Boolean(data?.services?.telemetry),
    },
  };
}

export async function fetchOpsOverview({
  fetchImpl,
  platform = "ios",
  appVersion = "1.0.0",
  configPath,
  upgradePath,
  telemetryPath,
} = {}) {
  const status = await fetchOpsStatus(fetchImpl);
  const query = `platform=${encodeURIComponent(platform)}&appVersion=${encodeURIComponent(appVersion)}`;

  const overview = {
    status,
    platform,
    appVersion,
    config: {
      configured: status.services.config,
      ok: false,
      data: null,
      error: null,
    },
    upgrade: {
      configured: status.services.upgrade,
      ok: false,
      data: null,
      error: null,
    },
    telemetry: {
      configured: status.services.telemetry,
      ok: false,
      data: null,
      metrics: { ttiP95Ms: null, ttffP95Ms: null, apiP95Ms: null },
      error: null,
    },
  };

  const tasks = [];

  if (status.services.config) {
    tasks.push(
      fetchJsonWithFallback(
        fetchImpl,
        configPath ?? `/ops-api/config/v1/remote-config?${query}`,
        "/ops-api/config/health",
      )
        .then((data) => {
          overview.config.ok = true;
          overview.config.data = data;
        })
        .catch((err) => {
          overview.config.error = err?.message ?? "config-unavailable";
        }),
    );
  }

  if (status.services.upgrade) {
    tasks.push(
      fetchJsonWithFallback(
        fetchImpl,
        upgradePath ?? `/ops-api/upgrade/v1/upgrade-policy?${query}`,
        "/ops-api/upgrade/health",
      )
        .then((data) => {
          overview.upgrade.ok = true;
          overview.upgrade.data = data;
        })
        .catch((err) => {
          overview.upgrade.error = err?.message ?? "upgrade-unavailable";
        }),
    );
  }

  if (status.services.telemetry) {
    tasks.push(
      fetchJsonWithFallback(
        fetchImpl,
        telemetryPath ?? "/ops-api/telemetry/v1/metrics/summary",
        "/ops-api/telemetry/health",
      )
        .then((data) => {
          overview.telemetry.ok = true;
          overview.telemetry.data = data;
          overview.telemetry.metrics = extractTelemetryMetrics(data);
        })
        .catch((err) => {
          overview.telemetry.error = err?.message ?? "telemetry-unavailable";
        }),
    );
  }

  await Promise.all(tasks);
  return overview;
}

function formatMs(value) {
  return finiteNumber(value) !== null ? `${value} ms` : "—";
}

export function renderOpsSummaryCards(overview) {
  const grid = el("div", undefined, "ops-grid");
  const services = overview?.status?.services ?? {};

  // 1. Services connectivity card
  const servicesCard = el("article", undefined, "ops-card");
  servicesCard.append(el("h3", "服务连通状态"));
  const badges = el("div", undefined, "actions");
  for (const [key, label] of [
    ["release", "Release"],
    ["config", "Config"],
    ["upgrade", "Upgrade"],
    ["telemetry", "Telemetry"],
  ]) {
    const active = Boolean(services[key]);
    badges.append(
      el(
        "span",
        `${label}: ${active ? "已连接" : "未配置"}`,
        active ? "badge badge-ok" : "badge badge-muted",
      ),
    );
  }
  servicesCard.append(badges);
  grid.append(servicesCard);

  // 2. Remote Config card
  const configCard = el("article", undefined, "ops-card");
  configCard.append(el("h3", "远程配置快照"));
  if (!overview?.config?.configured) {
    configCard.append(el("p", "未配置 CONFIG_UPSTREAM", "muted"));
  } else if (overview.config.error) {
    configCard.append(el("p", `读取失败：${overview.config.error}`, "error"));
  } else {
    const data = overview.config.data ?? {};
    const features =
      data.features && typeof data.features === "object"
        ? Object.keys(data.features).length
        : null;
    const disabled = Array.isArray(data.disabledModules)
      ? data.disabledModules.join(", ") || "无"
      : null;
    configCard.append(
      kvList([
        ["版本 / Revision", data.revision ?? data.version ?? data.status ?? "—"],
        ["开关项数量", features ?? "—"],
        ["熔断模块", disabled ?? "—"],
      ]),
    );
  }
  grid.append(configCard);

  // 3. Upgrade Policy card
  const upgradeCard = el("article", undefined, "ops-card");
  upgradeCard.append(el("h3", "客户端升级策略"));
  if (!overview?.upgrade?.configured) {
    upgradeCard.append(el("p", "未配置 UPGRADE_UPSTREAM", "muted"));
  } else if (overview.upgrade.error) {
    upgradeCard.append(el("p", `读取失败：${overview.upgrade.error}`, "error"));
  } else {
    const data = overview.upgrade.data ?? {};
    const policy = data.policy && typeof data.policy === "object" ? data.policy : data;
    upgradeCard.append(
      kvList([
        ["目标平台", overview.platform ?? "—"],
        ["最低版本", policy.minimumVersion ?? policy.minVersion ?? "—"],
        ["推荐版本", policy.recommendedVersion ?? policy.latestVersion ?? "—"],
        [
          "策略动作",
          policy.action ??
            (policy.forceUpgrade === true
              ? "force-upgrade"
              : policy.forceUpgrade === false
                ? "optional"
                : data.status ?? "—"),
        ],
      ]),
    );
  }
  grid.append(upgradeCard);

  // 4. Telemetry / OTLP card
  const telemetryCard = el("article", undefined, "ops-card");
  telemetryCard.append(el("h3", "遥测与 OTLP 指标"));
  if (!overview?.telemetry?.configured) {
    telemetryCard.append(el("p", "未配置 TELEMETRY_UPSTREAM", "muted"));
  } else if (overview.telemetry.error) {
    telemetryCard.append(
      el("p", `读取失败：${overview.telemetry.error}`, "error"),
    );
  } else {
    const m = overview.telemetry.metrics ?? extractTelemetryMetrics(overview.telemetry.data);
    telemetryCard.append(
      kvList([
        ["TTI P95", formatMs(m.ttiP95Ms)],
        ["TTFF P95", formatMs(m.ttffP95Ms)],
        ["API P95", formatMs(m.apiP95Ms)],
      ]),
    );
  }
  grid.append(telemetryCard);

  return grid;
}

export function mountOpsHub({ fetchImpl } = {}) {
  const panel = document.getElementById("ops-hub-panel");
  if (!panel) return null;
  const refreshButton = document.getElementById("ops-hub-refresh");
  const statusEl = document.getElementById("ops-hub-status");
  const cardsEl = document.getElementById("ops-hub-cards");
  const platformEl = document.getElementById("ops-platform");
  const versionEl = document.getElementById("ops-app-version");

  async function refresh() {
    if (refreshButton) refreshButton.disabled = true;
    if (statusEl) {
      statusEl.textContent = "正在拉取运营总览…";
      statusEl.className = "muted";
    }
    try {
      const overview = await fetchOpsOverview({
        fetchImpl,
        platform: platformEl?.value || "ios",
        appVersion: versionEl?.value?.trim() || "1.0.0",
      });
      if (cardsEl) cardsEl.replaceChildren(renderOpsSummaryCards(overview));
      if (statusEl) {
        statusEl.textContent = `运营总览已更新（${overview.platform} · v${overview.appVersion}）`;
        statusEl.className = "success";
      }
      return overview;
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `运营总览加载失败：${err?.message ?? "unknown"}`;
        statusEl.className = "error";
      }
      return null;
    } finally {
      if (refreshButton) refreshButton.disabled = false;
    }
  }

  refreshButton?.addEventListener("click", () => {
    void refresh();
  });

  return { refresh };
}

if (typeof window !== "undefined" && document.getElementById("ops-hub-panel")) {
  mountOpsHub();
}
