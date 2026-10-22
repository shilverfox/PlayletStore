import { ReleaseClient, releaseSpec, uploadPlan } from "./api.mjs";
export function node(tag, text, attributes = {}) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === "class") n.className = value;
    else if (key === "onClick") n.addEventListener("click", value);
    else n.setAttribute(key, String(value));
  }
  return n;
}
export function table(headers, rows) {
  const wrap = node("div", undefined, { class: "table-wrap" }),
    t = node("table"),
    head = node("tr");
  headers.forEach((h) => head.append(node("th", h)));
  t.append(head);
  for (const row of rows) {
    const tr = node("tr");
    for (const value of row) {
      const td = node("td");
      td.append(value?.nodeType ? value : node("span", value ?? "—"));
      tr.append(td);
    }
    t.append(tr);
  }
  if (!rows.length) {
    const tr = node("tr");
    tr.append(node("td", "暂无记录", { colspan: headers.length }));
    t.append(tr);
  }
  wrap.append(t);
  return wrap;
}
export function description(values) {
  const dl = node("dl");
  for (const [key, value] of Object.entries(values)) {
    dl.append(
      node("dt", key),
      node(
        "dd",
        typeof value === "object" ? JSON.stringify(value) : (value ?? "—"),
      ),
    );
  }
  return dl;
}
const button = (text, fn, kind = "") =>
  node("button", text, { type: "button", class: kind, onClick: fn });
const field = (label, type = "text", value = "") => {
  const box = node("label", label),
    input = node("input", undefined, { type });
  input.value = value;
  box.append(input);
  return { box, input };
};
const select = (label, options) => {
  const box = node("label", label),
    input = node("select", undefined, { "aria-label": label });
  for (const [value, text] of options)
    input.append(node("option", text, { value }));
  box.append(input);
  return { box, input };
};
const code = (value) => node("code", value);
const selectionOptions = (input, options) => {
  const previous = input.value;
  input.replaceChildren(
    ...options.map(([value, text]) =>
      node("option", text, {
        value,
        ...(value === previous ? { selected: "" } : {}),
      }),
    ),
  );
};
/** Explicitly filters loaded records only; every older page remains reachable. */
export function pagedHistory({
  client,
  route,
  field: collection,
  identity,
  label,
  isCurrent,
  render,
  onRows = () => {},
}) {
  const element = node("section", undefined, { "aria-label": label + "分页" }),
    items = node("div"),
    summary = node("p", "", { role: "status" }),
    filter = field("筛选已加载" + label),
    error = node("p", "", { role: "alert", class: "error" });
  let rows = [],
    cursor = null,
    exhausted = false,
    pending = null,
    disposed = false,
    epoch = 0,
    controller = new AbortController();
  const seen = new Set(),
    more = button("加载更多" + label, () => {
      void load();
    }),
    reset = button("重新读取" + label, () => {
      void load(true);
    });
  function controls() {
    for (const [control, locked] of [
      [more, !!pending || exhausted],
      [reset, !!pending],
    ]) {
      control.disabled = locked;
      if (locked) control.setAttribute("data-locked", "");
      else control.removeAttribute("data-locked");
    }
    more.textContent = pending
      ? "正在加载" + label
      : error.textContent
        ? "重试加载" + label
        : exhausted
          ? label + "已全部加载"
          : "加载更多" + label;
    summary.textContent = `已加载 ${rows.length} 条${label}${exhausted ? "；已到末页" : "；可继续读取更早记录"}。筛选仅作用于已加载记录。`;
  }
  function paint() {
    const term = filter.input.value.trim().toLocaleLowerCase();
    items.replaceChildren(
      render(
        rows.filter(
          (row) =>
            !term || JSON.stringify(row).toLocaleLowerCase().includes(term),
        ),
        rows,
      ),
    );
    onRows(rows);
    controls();
  }
  async function load(restart = false) {
    if (disposed || !isCurrent()) return;
    if (pending) return pending;
    if (exhausted && !restart) return;
    if (restart) {
      controller.abort();
      controller = new AbortController();
      epoch++;
      rows = [];
      cursor = null;
      exhausted = false;
      seen.clear();
      filter.input.value = "";
      paint();
    }
    const ticket = epoch,
      token = cursor;
    error.textContent = "";
    const task = (async () => {
      try {
        const result = await client.request(
          route +
            "?limit=100" +
            (token ? "&cursor=" + encodeURIComponent(token) : ""),
          { signal: controller.signal },
        );
        if (disposed || !isCurrent() || ticket !== epoch) return;
        const next = result.page?.nextCursor;
        if (
          !result.page ||
          !Number.isSafeInteger(result.page.limit) ||
          result.page.limit < 1 ||
          result.page.limit > 500 ||
          !Array.isArray(result[collection]) ||
          result[collection].length > result.page.limit ||
          (next !== null &&
            (typeof next !== "string" ||
              !next ||
              next.length > 2048 ||
              !result[collection].length ||
              next === token ||
              seen.has(next)))
        )
          throw Error("分页响应无效或游标未前进，请重新读取");
        const merged = new Map(rows.map((row) => [identity(row), row]));
        for (const row of result[collection]) {
          const id = identity(row);
          if (
            !(
              (typeof id === "string" && id) ||
              (Number.isSafeInteger(id) && id >= 0)
            )
          )
            throw Error("分页记录缺少标识");
          if (!merged.has(id)) merged.set(id, row);
        }
        if (token) seen.add(token);
        rows = [...merged.values()];
        cursor = next;
        exhausted = next === null;
        paint();
      } catch (caught) {
        if (disposed || !isCurrent() || ticket !== epoch) return;
        if (caught.status === 410 && caught.message === "cursor-expired") {
          rows = [];
          cursor = null;
          exhausted = false;
          seen.clear();
          paint();
          error.textContent =
            "历史游标已过期，旧页已清除；请重新读取最新历史。";
        } else
          error.textContent =
            caught.status === 403
              ? "权限不足，不能读取当前历史。"
              : `读取失败：${caught.message}。可重试当前页。`;
      } finally {
        if (ticket === epoch) {
          pending = null;
          controls();
        }
      }
    })();
    pending = task;
    controls();
    return task;
  }
  filter.input.addEventListener("input", paint);
  element.append(filter.box, summary, error, items, more, reset);
  controls();
  return {
    element,
    load,
    get rows() {
      return rows;
    },
    dispose() {
      disposed = true;
      epoch++;
      controller.abort();
      rows = [];
      cursor = null;
      seen.clear();
      items.replaceChildren();
    },
  };
}
export async function renderPageLoad(
  { target, isCurrent, onStatus, retry, scope },
  work,
) {
  if (!isCurrent()) return;
  target.replaceChildren(node("p", "正在读取服务端…"));
  onStatus(`正在读取 ${scope}`);
  try {
    const view = await work();
    if (!isCurrent()) return;
    target.replaceChildren(view);
    onStatus(`已加载 ${scope}`);
  } catch (error) {
    if (!isCurrent()) return;
    const message =
      error.status === 403
        ? "权限不足：当前凭证不能读取此页面。请选择有权限的应用/环境，或重新登录。"
        : error.name === "AbortError"
          ? "读取已取消，可以重试。"
          : `读取失败：${error.message}。请重试。`;
    target.replaceChildren(
      node("p", message, { class: "error", role: "alert" }),
      button("重试读取", retry),
    );
    onStatus(message, true);
  }
}
export function startConsole({
  fetchImpl,
  clipboard = globalThis.navigator?.clipboard,
} = {}) {
  const $ = (id) => document.getElementById(id),
    client = new ReleaseClient({
      base: document.querySelector("meta[name=foundation-api]").content,
      fetchImpl,
    });
  let tab = "modules",
    generation = 0,
    busy = null,
    channelView = null,
    issuedCredential = null,
    issuedPanel = null;
  let pageDisposers = [],
    channelHistoryDispose;
  function clearPages() {
    for (const dispose of pageDisposers) dispose();
    pageDisposers = [];
    channelHistoryDispose = undefined;
  }
  function historyPage(options) {
    const ticket = generation,
      page = pagedHistory({
        client,
        isCurrent: () => ticket === generation,
        ...options,
      });
    pageDisposers.push(() => page.dispose());
    return page;
  }
  const tabs = [
    ["applications", "应用"],
    ["modules", "模块"],
    ["uploads", "上传"],
    ["artifacts", "制品与门禁"],
    ["releases", "发布组合"],
    ["channels", "渠道与灰度"],
    ["credentials", "环境凭证"],
    ["access", "权限与审计"],
  ];
  const status = (text, error = false) => {
    $("status").textContent = text;
    $("status").className = error ? "error" : "success";
  };
  async function run(work) {
    if (busy) return;
    const marker = {},
      ticket = generation;
    busy = marker;
    $("app").disabled = true;
    $("environment").disabled = true;
    document.querySelectorAll("button").forEach((b) => {
      if (!b.closest("dialog") && b.id !== "logout") b.disabled = true;
    });
    try {
      await work();
    } catch (e) {
      if (ticket !== generation) return;
      status(
        e.status === 403
          ? "权限不足：当前凭证不能执行此操作。"
          : e.status === 409
            ? `状态冲突：${e.message}。请刷新并重新核对，未自动重试。`
            : e.name === "AbortError"
              ? "请求已取消"
              : e.message,
        true,
      );
    } finally {
      if (busy !== marker) return;
      busy = null;
      $("app").disabled = false;
      $("environment").disabled = false;
      document
        .querySelectorAll("button")
        .forEach((b) => (b.disabled = b.hasAttribute("data-locked")));
    }
  }
  function confirm(title, details, { global = false } = {}) {
    const dialog = $("confirm");
    const ticket = generation;
    $("confirm-title").textContent = title;
    $("confirm-details").replaceChildren(
      description({
        ...(global
          ? { 作用域: "全局应用注册（仅 bootstrap）" }
          : { 应用: client.appId, 环境: client.environment }),
        ...details,
      }),
    );
    return new Promise((resolve) => {
      dialog.addEventListener(
        "close",
        () =>
          resolve(ticket === generation && dialog.returnValue === "confirm"),
        { once: true },
      );
      dialog.returnValue = "cancel";
      dialog.showModal();
    });
  }
  function clearIssued() {
    if (issuedCredential) issuedCredential.token = "";
    issuedCredential = null;
    issuedPanel?.replaceChildren();
    issuedPanel = null;
  }
  async function mutate(title, details, path, value = {}, method = "POST") {
    if (!(await confirm(title, details))) return false;
    await client.request(path, { method, value });
    status(`${title}已提交，服务端已确认`);
    return true;
  }
  function heading(title, help) {
    const h = node("div");
    h.append(node("h2", title));
    if (help) h.append(node("p", help));
    return h;
  }
  function renderNav() {
    for (const [key, title] of tabs)
      $("navigation").append(
        button(title, () =>
          run(async () => {
            tab = key;
            await load();
          }),
        ),
      );
  }
  async function load() {
    clearIssued();
    clearPages();
    const ticket = ++generation;
    const target = $("content");
    const page = tab;
    const scope = client.appId
      ? `${client.appId} / ${client.environment}`
      : "尚无应用 / 全局应用管理";
    $("scope-label").textContent = scope;
    [...$("navigation").children].forEach(
      (b, i) => (b.className = tabs[i][0] === page ? "active" : ""),
    );
    const loaders = {
      applications,
      modules,
      uploads,
      artifacts,
      releases,
      channels,
      credentials,
      access,
    };
    await renderPageLoad(
      {
        target,
        isCurrent: () => ticket === generation,
        onStatus: status,
        retry: () => run(load),
        scope,
      },
      !client.appId && page !== "applications"
        ? async () =>
            heading("请先创建或选择应用", "全局应用注册仅 bootstrap 凭证可用。")
        : loaders[page],
    );
  }
  async function refreshApps(preferred) {
    const result = await client.request("/v1/apps", { global: true });
    const chosen =
      result.apps.find((a) => a.appId === preferred)?.appId ??
      result.apps[0]?.appId;
    $("app").replaceChildren(
      ...result.apps.map((a) =>
        node("option", a.displayName ?? a.appId, {
          value: a.appId,
          ...(a.appId === chosen ? { selected: "" } : {}),
        }),
      ),
    );
    if (chosen) client.select(chosen, $("environment").value);
    return result;
  }
  async function applications() {
    const result = await client.request("/v1/apps", { global: true });
    const view = heading(
      "应用管理",
      "应用注册为全局操作，仅 bootstrap 凭证有权限；普通环境凭证只能看到可访问应用。应用 ID 创建后不可修改。",
    );
    view.append(
      table(
        ["应用 ID", "显示名称"],
        result.apps.map((a) => [code(a.appId), a.displayName]),
      ),
      button("刷新可访问应用", () =>
        run(async () => {
          await refreshApps(client.appId);
          await load();
        }),
      ),
    );
    const form = node("form", undefined, { id: "application-create" }),
      appId = field("新应用 ID"),
      displayName = field("显示名称");
    appId.input.id = "new-app-id";
    appId.input.required = true;
    appId.input.maxLength = 128;
    displayName.input.id = "new-app-name";
    displayName.input.required = true;
    displayName.input.maxLength = 128;
    form.append(
      appId.box,
      displayName.box,
      node("button", "创建应用", { class: "primary" }),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void run(async () => {
        const value = {
          appId: appId.input.value.trim(),
          displayName: displayName.input.value.trim(),
        };
        if (
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.appId) ||
          !value.displayName ||
          value.displayName.length > 128
        )
          throw Error("请输入有效应用 ID 和显示名称");
        if (
          !(await confirm(
            "创建应用",
            { 新应用: value.appId, 显示名称: value.displayName },
            { global: true },
          ))
        )
          return;
        await client.request("/v1/apps", {
          global: true,
          method: "POST",
          value,
        });
        await refreshApps(value.appId);
        await load();
      });
    });
    view.append(form);
    return view;
  }

  async function modules() {
    const result = await client.request("/modules");
    const view = heading(
      "模块目录",
      `模块注册后不可覆盖。当前返回 ${result.modules.length} 个模块；服务端未提供分页接口。新应用可在“应用”页面由 bootstrap 创建。`,
    );
    view.append(
      table(
        ["模块 ID", "显示名称"],
        result.modules.map((m) => [code(m.moduleId), m.displayName]),
      ),
    );
    const form = node("form"),
      id = field("新模块 ID"),
      name = field("显示名称");
    form.append(id.box, name.box, node("button", "注册模块"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void run(async () => {
        if (
          await mutate(
            "注册模块",
            { 模块: id.input.value, 名称: name.input.value },
            "/modules",
            { moduleId: id.input.value, displayName: name.input.value },
          )
        )
          await load();
      });
    });
    view.append(form);
    return view;
  }
  async function uploads() {
    const view = heading(
      "上传已签名制品",
      "选择 CI 产出的完整 signed envelope 和制品目录。浏览器逐文件发送二进制，服务端验证签名、大小和完整 SHA 后才登记。",
    );
    let envelope = null,
      files = [];
    const envelopeField = field("签名 envelope JSON", "file");
    envelopeField.input.accept = ".json";
    const directory = field("完整制品目录", "file");
    directory.input.multiple = true;
    directory.input.setAttribute("webkitdirectory", "");
    const preview = node("div"),
      progress = node("p");
    envelopeField.input.addEventListener("change", () => {
      void run(async () => {
        const f = envelopeField.input.files[0];
        if (!f || f.size > 1048576) throw Error("请选择不超过1MiB的签名JSON");
        envelope = JSON.parse(await f.text());
        const m = envelope.manifest;
        if (!m?.files || !envelope.signature)
          throw Error("缺少manifest/signature");
        preview.replaceChildren(
          description({
            模块: m.moduleId,
            版本: m.moduleVersion,
            平台: m.platform,
            构建: m.buildId,
            制品: m.artifactId,
            签名keyId: envelope.signature.keyId,
          }),
          table(
            ["文件路径", "字节", "SHA256"],
            m.files.map((f) => [f.path, f.size, code(f.sha256)]),
          ),
        );
      });
    });
    directory.input.addEventListener("change", () => {
      files = [...directory.input.files];
      progress.textContent = `已选择 ${files.length} 个文件`;
    });
    view.append(
      envelopeField.box,
      directory.box,
      preview,
      button(
        "验证所选文件并上传",
        () =>
          run(async () => {
            const plan = uploadPlan(envelope, files);
            if (
              !(await confirm("上传签名制品", {
                模块: envelope.manifest.moduleId,
                制品: envelope.manifest.artifactId,
                文件数: plan.length,
                总字节: plan.reduce((s, p) => s + p.file.size, 0),
              }))
            )
              return;
            try {
              await client.upload(envelope, files, (p) => {
                progress.textContent = `上传 ${p.uploadId} · ${p.completed}/${p.total} 文件已校验完成 · ${p.path}`;
              });
            } catch (error) {
              if (progress.isConnected)
                progress.replaceChildren(
                  node(
                    "span",
                    `${error.uploadId ? `上传 ${error.uploadId}` : "上传请求"}未确认完成。请求或文件可能已部分提交；先刷新已有上传状态，再用相同 envelope/目录“继续缺失文件”或“重试完成校验”。取消后重新上传将创建独立任务。`,
                    { class: "error" },
                  ),
                  button("刷新已有上传状态", () => run(load)),
                );
              throw error;
            }
            status("制品完整上传并登记成功");
            await load();
          }),
        "primary",
      ),
      progress,
    );
    const uploaded = historyPage({
      route: "/uploads",
      field: "uploads",
      identity: (r) => r.uploadId,
      label: "上传",
      render: (records) =>
        table(
          ["上传ID", "制品", "状态", "操作"],
          records.map((u) => {
            const actions = node("div", undefined, { class: "actions" }),
              detail = node("div");
            actions.append(
              button("读取上传状态", () =>
                run(async () => {
                  const current = await client.request(
                    `/uploads/${encodeURIComponent(u.uploadId)}`,
                  );
                  detail.replaceChildren(
                    table(
                      ["文件", "状态"],
                      current.files.map((f) => [f.path, f.status]),
                    ),
                  );
                }),
              ),
            );
            if (u.status === "pending")
              actions.append(
                button("继续缺失文件", () =>
                  run(async () => {
                    if (envelope?.manifest?.artifactId !== u.artifactId)
                      throw Error(
                        "先选择与此上传制品 ID 一致的签名 envelope 和完整目录",
                      );
                    uploadPlan(envelope, files);
                    if (
                      !(await confirm("继续已有上传", {
                        上传: u.uploadId,
                        制品: u.artifactId,
                        说明: "先读取服务端状态，只重传未完成文件，最后再次完整校验",
                      }))
                    )
                      return;
                    await client.resumeUpload(
                      u.uploadId,
                      envelope,
                      files,
                      (p) => {
                        progress.textContent = `上传 ${p.uploadId} · 本次 ${p.completed}/${p.total} 文件已完成`;
                      },
                    );
                    await load();
                  }),
                ),
                button("重试完成校验", () =>
                  run(async () => {
                    if (
                      !(await confirm("重试完成上传", {
                        上传: u.uploadId,
                        制品: u.artifactId,
                        说明: "先读取文件状态；文件未齐则拒绝。完整清单校验通过后才登记制品",
                      }))
                    )
                      return;
                    try {
                      await client.retryComplete(u.uploadId);
                    } catch (error) {
                      if (error.message === "upload-files-incomplete")
                        throw Error(
                          "文件尚未全部完成，请读取上传状态，选择相同 envelope 和目录后继续缺失文件",
                        );
                      throw error;
                    }
                    await load();
                  }),
                ),
                button(
                  "取消待处理上传",
                  () =>
                    run(async () => {
                      const current = await client.request(
                        `/uploads/${encodeURIComponent(u.uploadId)}`,
                      );
                      if (
                        current.status !== "pending" ||
                        current.files.some((f) => f.status === "writing")
                      )
                        throw Error(
                          "上传正在写入/校验或已结束，不能取消；请刷新状态",
                        );
                      if (
                        await mutate(
                          "取消上传",
                          {
                            上传: u.uploadId,
                            状态: current.status,
                            影响: "删除暂存；已完成制品不受影响",
                          },
                          `/uploads/${u.uploadId}`,
                          {},
                          "DELETE",
                        )
                      )
                        await load();
                    }),
                  "danger",
                ),
              );
            actions.append(detail);
            return [code(u.uploadId), code(u.artifactId), u.status, actions];
          }),
        ),
    });
    view.append(node("h3", "已有上传"), uploaded.element);
    await uploaded.load();
    return view;
  }
  async function artifacts() {
    const view = heading(
      "不可变制品与平台门禁",
      "可逐页读取完整制品历史。门禁是管理员对外部测试证据的 attest。production 只接受 device；选择该值不能替代真实设备验证。",
    );
    const listed = historyPage({
      route: "/artifacts",
      field: "artifacts",
      identity: (r) => r.manifest.artifactId,
      label: "制品",
      render: (records) => {
        const cards = node("div");
        for (const a of records) {
          const m = a.manifest,
            card = node("article");
          card.append(
            node("h3", `${m.moduleId} ${m.moduleVersion} · ${m.platform}`),
            description({
              制品: m.artifactId,
              构建: m.buildId,
              Runtime: m.runtimeId,
              文件数: m.files.length,
              签名keyId: a.signature.keyId,
            }),
          );
          const gate = node("div");
          const fetchGate = () =>
            run(async () => {
              const r = await client.request(
                `/artifacts/${encodeURIComponent(m.artifactId).replace("%3A", ":")}/gate`,
              );
              gate.replaceChildren(
                r.gate ? description(r.gate) : node("p", "尚无门禁证据"),
              );
            });
          const gateStatus = select("门禁结果", [
              ["passed", "passed"],
              ["failed", "failed"],
            ]),
            kind = select("验证类型", [
              ["simulator", "simulator"],
              ["device", "device"],
            ]),
            evidence = field("外部证据引用");
          card.append(
            button("读取门禁", fetchGate),
            gate,
            gateStatus.box,
            kind.box,
            evidence.box,
            button("提交门禁 attest", () =>
              run(async () => {
                if (
                  await mutate(
                    "记录平台门禁",
                    {
                      制品: m.artifactId,
                      构建: m.buildId,
                      结果: gateStatus.input.value,
                      类型: kind.input.value,
                      证据: evidence.input.value,
                    },
                    `/artifacts/${encodeURIComponent(m.artifactId).replace("%3A", ":")}/gate`,
                    {
                      status: gateStatus.input.value,
                      kind: kind.input.value,
                      evidence: evidence.input.value,
                      buildId: m.buildId,
                    },
                    "PUT",
                  )
                )
                  await load();
              }),
            ),
          );
          cards.append(card);
        }
        return cards;
      },
    });
    view.append(listed.element);
    await listed.load();
    return view;
  }
  async function releases() {
    const view = heading(
      "发布组合",
      "制品与发布历史均可继续加载更早记录。选定每个平台完整模块集合。Runtime由制品继承；SDK/系统版本/能力需明确确认。",
    );
    const selected = new Map(),
      build = field("CI 构建来源");
    view.append(build.box);
    const artifactChoices = historyPage({
      route: "/artifacts",
      field: "artifacts",
      identity: (r) => r.manifest.artifactId,
      label: "可选制品",
      onRows: (records) => {
        const ids = new Set(records.map((a) => a.manifest.artifactId));
        for (const id of selected.keys()) if (!ids.has(id)) selected.delete(id);
      },
      render: (records) =>
        table(
          ["选择", "模块 / 版本", "平台", "构建 / Runtime"],
          records.map((a) => {
            const m = a.manifest,
              check = node("input", undefined, {
                type: "checkbox",
                "aria-label": `${m.platform} ${m.moduleId} ${m.moduleVersion}`,
              });
            check.checked = selected.has(m.artifactId);
            check.addEventListener("change", () =>
              check.checked
                ? selected.set(m.artifactId, a)
                : selected.delete(m.artifactId),
            );
            return [
              check,
              `${m.moduleId} ${m.moduleVersion}`,
              m.platform,
              code(`${m.buildId} / ${m.runtimeId}`),
            ];
          }),
        ),
    });
    view.append(artifactChoices.element);
    const settings = {};
    for (const platform of ["android", "ios", "harmony"]) {
      const fs = node("fieldset");
      fs.append(node("legend", platform));
      const sdk = field("宿主SDK版本", "text", "1.0.0"),
        os = field("OS API", "number", "34"),
        caps = field("SDK能力（逗号分隔）", "text", "network");
      settings[platform] = { sdk, os, caps };
      fs.append(sdk.box, os.box, caps.box);
      view.append(fs);
    }
    view.append(
      button(
        "审查并创建草稿",
        () =>
          run(async () => {
            const sdkVersion = {},
              osApi = {},
              capabilities = {};
            for (const [platform, s] of Object.entries(settings)) {
              sdkVersion[platform] = s.sdk.input.value;
              osApi[platform] = s.os.input.value;
              capabilities[platform] = s.caps.input.value
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean);
            }
            const spec = releaseSpec([...selected.values()], {
              buildSource: build.input.value,
              sdkVersion,
              osApi,
              capabilities,
            });
            if (
              await mutate(
                "创建不可变发布草稿",
                {
                  构建来源: spec.buildSource,
                  平台模块: Object.fromEntries(
                    Object.entries(spec.variants).map(([p, v]) => [
                      p,
                      v.artifacts,
                    ]),
                  ),
                  宿主配置: Object.fromEntries(
                    Object.entries(spec.variants).map(([p, v]) => [p, v.host]),
                  ),
                },
                "/releases",
                spec,
              )
            )
              await load();
          }),
        "primary",
      ),
    );
    const base = select("对比基线", []);
    const listed = historyPage({
      route: "/releases",
      field: "releases",
      identity: (r) => r.releaseId,
      label: "发布",
      onRows: (records) =>
        selectionOptions(
          base.input,
          records.map((r) => [r.releaseId, r.releaseId]),
        ),
      render: (records) => {
        const cards = node("div");
        for (const r of records) {
          const card = node("article"),
            detail = node("div");
          card.append(
            node("h3", r.status),
            code(r.releaseId),
            table(
              ["平台", "模块", "制品"],
              Object.entries(r.spec.variants).flatMap(([p, v]) =>
                Object.entries(v.artifacts).map(([m, a]) => [p, m, code(a)]),
              ),
            ),
          );
          card.append(
            button("验证门禁与兼容", () =>
              run(async () => {
                const valid = await client.request(
                  `/releases/${r.releaseId}/validate`,
                  { method: "POST", value: {} },
                );
                detail.replaceChildren(description(valid));
                status("验证通过；发布时服务端仍会再次验证");
              }),
            ),
            button("查看变更", () =>
              run(async () => {
                if (!base.input.value || base.input.value === r.releaseId)
                  throw Error("需要另一发布作为基线");
                const diff = await client.request(
                  `/releases/${r.releaseId}/diff`,
                  {
                    method: "POST",
                    value: { baseReleaseId: base.input.value },
                  },
                );
                detail.replaceChildren(
                  table(
                    ["平台", "模块", "变更前", "变更后"],
                    diff.changes.map((c) => [
                      c.platform,
                      c.moduleId,
                      code(c.before ?? "—"),
                      code(c.after ?? "—"),
                    ]),
                  ),
                );
              }),
            ),
            button("发布此草稿", () =>
              run(async () => {
                await client.request(`/releases/${r.releaseId}/validate`, {
                  method: "POST",
                  value: {},
                });
                if (
                  await mutate(
                    "发布不可变组合",
                    {
                      发布: r.releaseId,
                      当前状态: r.status,
                      平台: Object.keys(r.spec.variants).join(","),
                    },
                    `/releases/${r.releaseId}/publish`,
                  )
                )
                  await load();
              }),
            ),
            detail,
          );
          cards.append(card);
        }
        return cards;
      },
    });
    view.append(
      node("h3", "历史发布与对比"),
      base.box,
      node("p", "以下发布共用所选对比基线；加载更多发布也会扩展基线选项。"),
      listed.element,
    );
    await Promise.all([artifactChoices.load(), listed.load()]);
    return view;
  }
  async function channels() {
    const listed = await client.request("/channels");
    const view = heading(
      "渠道、灰度与回滚",
      "所有指针变更使用当前 generation 做 CAS。冲突时刷新复核，不会自动覆盖。首发必须100%；停止部分灰度后回到baseline。",
    );
    const name = field(
      "渠道名称",
      "text",
      channelView ?? listed.channels[0]?.channel ?? "stable",
    );
    const details = node("div");
    const selection = select("目标已发布组合", []);
    const released = historyPage({
      route: "/releases",
      field: "releases",
      identity: (r) => r.releaseId,
      label: "渠道可选发布",
      onRows: (records) =>
        selectionOptions(
          selection.input,
          records
            .filter((r) => r.status === "published")
            .map((r) => [r.releaseId, r.releaseId]),
        ),
      render: (records) =>
        table(
          ["发布", "状态"],
          records.map((r) => [code(r.releaseId), r.status]),
        ),
    });
    view.append(
      name.box,
      selection.box,
      released.element,
      button("读取渠道与历史", () =>
        run(async () => {
          channelView = name.input.value;
          await showChannel(details, name.input.value, selection);
        }),
      ),
      details,
    );
    await released.load();
    await showChannel(details, name.input.value, selection);
    return view;
  }
  async function showChannel(target, name, selection) {
    channelHistoryDispose?.();
    const path = `/channels/${encodeURIComponent(name)}`;
    const rollback = select("历史回滚目标", []);
    const historical = historyPage({
      route: path + "/history",
      field: "history",
      identity: (r) => r.generation,
      label: "渠道历史",
      onRows: (records) =>
        selectionOptions(
          rollback.input,
          [...new Set(records.map((h) => h.current).filter(Boolean))].map(
            (id) => [id, id],
          ),
        ),
      render: (records) =>
        table(
          ["generation", "current", "baseline", "灰度", "stopped"],
          records.map((h) => [
            h.generation,
            code(h.current ?? "—"),
            code(h.baseline ?? "—"),
            `${h.rolloutBps / 100}%`,
            String(h.stopped),
          ]),
        ),
    });
    channelHistoryDispose = () => historical.dispose();
    const [state, , health] = await Promise.all([
      client.request(path),
      historical.load(),
      client.request(path + "/health"),
    ]);
    const percent = field("灰度百分比（0.01–100）", "number", "100");
    percent.input.min = "0.01";
    percent.input.max = "100";
    percent.input.step = "0.01";
    target.replaceChildren(
      description({
        渠道: name,
        generation: state.generation,
        current: state.current,
        previous: state.previous,
        baseline: state.baseline,
        灰度百分比: (state.rolloutBps ?? 0) / 100,
        stopped: state.stopped,
      }),
      percent.box,
      button(
        "推广 / 调整灰度",
        () =>
          run(async () => {
            const bps = Math.round(Number(percent.input.value) * 100);
            if (!selection.input.value || bps < 1 || bps > 10000)
              throw Error("选择目标发布及有效灰度比例");
            if (
              await mutate(
                "更新渠道推广",
                {
                  渠道: name,
                  当前发布: state.current,
                  目标发布: selection.input.value,
                  expectedGeneration: state.generation,
                  灰度: `${bps / 100}%`,
                },
                path + "/promote",
                {
                  expectedGeneration: state.generation,
                  releaseId: selection.input.value,
                  rolloutBps: bps,
                },
              )
            )
              await load();
          }),
        "primary",
      ),
      button(
        "停止当前灰度",
        () =>
          run(async () => {
            if (
              await mutate(
                "停止灰度",
                {
                  渠道: name,
                  当前发布: state.current,
                  回退baseline: state.baseline,
                  expectedGeneration: state.generation,
                },
                path + "/stop",
                { expectedGeneration: state.generation },
              )
            )
              await load();
          }),
        "danger",
      ),
      rollback.box,
      button(
        "回滚到所选历史发布",
        () =>
          run(async () => {
            if (!rollback.input.value) throw Error("没有可选择的历史发布");
            if (
              await mutate(
                "历史回滚",
                {
                  渠道: name,
                  当前发布: state.current,
                  目标发布: rollback.input.value,
                  expectedGeneration: state.generation,
                },
                path + "/rollback",
                {
                  expectedGeneration: state.generation,
                  releaseId: rollback.input.value,
                },
              )
            )
              await load();
          }),
        "danger",
      ),
      node("h3", "指针历史"),
      historical.element,
      node("h3", "健康回执聚合（自报，不是门禁）"),
      table(
        ["发布", "平台", "generation", "结果", "启动数", "安装数"],
        health.health.map((h) => [
          code(h.release),
          h.platform,
          h.generation,
          h.outcome,
          h.launches,
          h.installations,
        ]),
      ),
    );
  }
  async function credentials() {
    const view = heading(
      "环境凭证",
      "凭证仅授权当前应用和环境。签发需要 credentials 权限，且不能授予超出自身的权限；服务端最终裁决。一次性 token 只保留在当前页内存，切换页面/应用/环境、刷新页面或退出后清除。",
    );
    const scope = `${client.appId} / ${client.environment}`;
    const roles = {
      admin: [
        "read",
        "upload",
        "gate",
        "release",
        "promote",
        "credentials",
        "audit",
      ],
      publisher: ["read", "upload", "release", "promote"],
      reader: ["read", "audit"],
      client: ["resolve", "health"],
    };
    const role = select(
      "角色",
      ["reader", "publisher", "client", "admin"].map((name) => [name, name]),
    );
    role.input.id = "credential-role";
    const name = field("凭证名称"),
      ttl = field("有效期数值", "number", "24"),
      unit = select("有效期单位", [
        ["3600000", "小时"],
        ["60000", "分钟"],
        ["86400000", "天"],
      ]);
    name.input.id = "credential-label";
    name.input.required = true;
    name.input.maxLength = 128;
    ttl.input.id = "credential-ttl";
    ttl.input.min = "1";
    ttl.input.step = "1";
    ttl.input.required = true;
    unit.input.id = "credential-ttl-unit";
    const permissions = node("fieldset", undefined, {
      id: "credential-permissions",
    });
    function renderPermissions() {
      permissions.replaceChildren(
        node("legend", "权限（可收窄，例如 CI 只选 upload）"),
      );
      for (const p of roles[role.input.value] ?? []) {
        const label = node("label", p),
          check = node("input", undefined, {
            type: "checkbox",
            value: p,
            "aria-label": `permission ${p}`,
          });
        check.checked = true;
        label.prepend(check);
        permissions.append(label);
      }
    }
    // Explicit defaults also work for DOM implementations that do not auto-select.
    role.input.firstElementChild.setAttribute("selected", "");
    unit.input.firstElementChild.setAttribute("selected", "");
    role.input.addEventListener("change", renderPermissions);
    renderPermissions();
    const form = node("form", undefined, { id: "credential-create" }),
      secret = node("section", undefined, {
        id: "issued-credential",
        class: "credential-secret",
        hidden: "",
      }),
      listed = node("div", undefined, { id: "credential-list" });
    issuedPanel = secret;
    form.append(
      name.box,
      role.box,
      ttl.box,
      unit.box,
      permissions,
      node("button", "签发环境凭证", { class: "primary" }),
    );
    async function list() {
      const result = await client.request("/credentials");
      listed.replaceChildren(
        table(
          ["名称 / ID", "授权作用域 / 角色 / 权限", "有效期", "状态", "操作"],
          result.credentials.map((c) => {
            const state = c.revoked
              ? "已撤销"
              : c.expiresAt <= Date.now()
                ? "已过期"
                : "有效";
            let action = node("span", "—");
            if (!c.revoked)
              action = button(
                "撤销凭证",
                () =>
                  run(async () => {
                    if (
                      !(await confirm("撤销环境凭证", {
                        凭证名称: c.label,
                        凭证ID: c.credentialId,
                        授权: c.grants,
                        影响: "立即阻断新调用及由此凭证签发的下载 grant",
                      }))
                    )
                      return;
                    await client.request(
                      `/credentials/${encodeURIComponent(c.credentialId)}`,
                      { method: "DELETE", value: {} },
                    );
                    if (issuedCredential?.credentialId === c.credentialId) {
                      clearIssued();
                      secret.hidden = true;
                      issuedPanel = secret;
                    }
                    await list();
                    status("凭证已撤销；对应下载授权也被阻断");
                  }),
                "danger",
              );
            return [
              description({ 名称: c.label, ID: c.credentialId }),
              c.grants
                .map(
                  (g) =>
                    `${g.appId} / ${g.environment} · ${g.role} [${g.permissions.join(", ")}]`,
                )
                .join("；"),
              new Date(c.expiresAt).toLocaleString(),
              state,
              action,
            ];
          }),
        ),
      );
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void run(async () => {
        const selected = [...permissions.querySelectorAll("input")]
          .filter((p) => p.checked)
          .map((p) => p.value);
        const ttlMs = Number(ttl.input.value) * Number(unit.input.value),
          label = name.input.value.trim();
        if (
          !label ||
          label.length > 128 ||
          !selected.length ||
          !Number.isSafeInteger(ttlMs) ||
          ttlMs < 1000 ||
          ttlMs > 31536000000
        )
          throw Error("填写名称、至少一项权限和有效期（最长365天）");
        const value = {
          label,
          role: role.input.value,
          permissions: selected,
          ttlMs,
        };
        const ttlUnit = [...unit.input.querySelectorAll("option")].find(
          (option) => option.value === unit.input.value,
        )?.textContent;
        if (
          !(await confirm("签发环境凭证", {
            凭证名称: label,
            角色: value.role,
            权限: selected,
            有效期: `${ttl.input.value} ${ttlUnit}`,
            说明: "只授权当前应用/环境；重试会创建新的独立凭证",
          }))
        )
          return;
        const result = await client.request("/credentials", {
          method: "POST",
          value,
        });
        if (
          typeof result.token !== "string" ||
          !/^[A-Za-z0-9._~-]{32,256}$/.test(result.token)
        )
          throw Error(
            "签发响应无有效一次性 token，请读取凭证列表核对状态，勿自动重试",
          );
        clearIssued();
        issuedPanel = secret;
        issuedCredential = {
          token: result.token,
          credentialId: result.credentialId,
        };
        result.token = "";
        secret.hidden = false;
        secret.replaceChildren(
          node("h3", "凭证已签发 · 一次性 token"),
          description({
            作用域: scope,
            凭证ID: result.credentialId,
            名称: label,
            过期时间: new Date(result.expiresAt).toLocaleString(),
          }),
          node(
            "p",
            "token 不显示在页面或诊断中。请立即复制到受控密钥系统；离开此页后无法再次取得。复制后的系统剪贴板由你管理。",
          ),
          button("复制一次性 token", () =>
            run(async () => {
              if (!issuedCredential || !clipboard?.writeText)
                throw Error(
                  "无法访问剪贴板，请在 HTTPS 页面使用支持 Clipboard API 的浏览器；勿刷新或离开此页",
                );
              const ticket = generation;
              await clipboard.writeText(issuedCredential.token);
              if (ticket === generation)
                status("一次性 token 已复制，请保存到受控密钥系统");
            }),
          ),
          button("清除一次性 token", () => {
            clearIssued();
            secret.hidden = true;
            issuedPanel = secret;
            status("一次性 token 已从页面内存清除");
          }),
        );
        secret.querySelectorAll("button").forEach((button) => {
          button.disabled = true;
        });
        status("凭证已签发，仅保留本次一次性 token；请立即复制");
        // A list failure must not discard the only copy of a successfully issued token.
        try {
          await list();
        } catch (error) {
          if (secret.isConnected)
            listed.replaceChildren(
              node(
                "p",
                "凭证已签发，但列表刷新失败。请先复制 token，再重试读取列表。",
                { class: "error" },
              ),
            );
        }
      });
    });
    view.append(
      form,
      secret,
      button("刷新凭证列表", () => run(list)),
      listed,
    );
    await list();
    return view;
  }
  async function access() {
    const view = heading(
      "权限与审计",
      "服务端是唯一权限裁决者。管理接口没有当前凭证自省接口；403明确显示拒绝，不以按钮可见性推断授权。凭证签发和撤销在“环境凭证”页管理。审计支持真实 afterSequence 分页。",
    );
    const creds = node("div"),
      audit = node("div");
    let after = 0;
    view.append(
      button("读取凭证授权列表", () =>
        run(async () => {
          const r = await client.request("/credentials");
          creds.replaceChildren(
            table(
              ["名称", "角色 / permissions", "有效期", "状态"],
              r.credentials.map((c) => [
                c.label,
                JSON.stringify(c.grants),
                new Date(c.expiresAt).toLocaleString(),
                c.revoked ? "revoked" : "active",
              ]),
            ),
          );
        }),
      ),
      creds,
      button("读取下一页审计", () =>
        run(async () => {
          const r = await client.request("/audit", {
            method: "POST",
            value: { afterSequence: after, limit: 100 },
          });
          audit.append(
            table(
              ["序号", "时间", "操作者", "操作", "目标"],
              r.events.map((e) => [
                e.sequence,
                new Date(e.createdAt).toLocaleString(),
                e.actor,
                e.action,
                code(e.target),
              ]),
            ),
          );
          if (r.events.length) after = r.events.at(-1).sequence;
          status(`已读取${r.events.length}条审计`);
        }),
      ),
      audit,
    );
    return view;
  }
  $("login").addEventListener("submit", (e) => {
    e.preventDefault();
    const token = $("token").value;
    $("token").value = "";
    void run(async () => {
      client.login(token);
      const result = await refreshApps();
      if (!result.apps.length) {
        tab = "applications";
      }
      $("login-panel").hidden = true;
      $("workspace").hidden = false;
      $("logout").hidden = false;
      status("已登录。凭证只存在页面内存。");
      await load();
    });
  });
  function logout() {
    generation++;
    busy = null;
    clearIssued();
    clearPages();
    client.logout();
    const dialog = $("confirm");
    if (dialog.open) {
      dialog.returnValue = "cancel";
      dialog.close();
    }
    $("confirm-details").replaceChildren();
    $("content").replaceChildren();
    $("workspace").hidden = true;
    $("login-panel").hidden = false;
    $("logout").hidden = true;
    $("token").value = "";
    $("app").replaceChildren();
    $("scope-label").textContent = "";
    $("app").disabled = false;
    $("environment").disabled = false;
    document.querySelectorAll("button").forEach((b) => {
      b.disabled = b.hasAttribute("data-locked");
    });
    status("已退出并取消在途请求");
  }
  $("logout").addEventListener("click", logout);
  $("refresh").addEventListener("click", () => run(load));
  for (const id of ["app", "environment"])
    $(id).addEventListener("change", () => {
      clearIssued();
      if ($("app").value) client.select($("app").value, $("environment").value);
      channelView = null;
      void load();
    });
  window.addEventListener("pagehide", logout);
  renderNav();
  return { client, logout };
}
if (typeof window !== "undefined" && document.getElementById("login"))
  startConsole();
