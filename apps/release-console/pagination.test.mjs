import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { parseHTML } from "linkedom";
import { startConsole, pagedHistory, node } from "./app.mjs";
import { createConsoleServer } from "./server.mjs";
import { paginationFixture } from "../../services/release-api/pagination-fixture.mjs";
const pause = () => new Promise((r) => setTimeout(r, 5));
async function until(check) {
  for (let n = 0; n < 1500; n++) {
    if (await check()) return;
    await pause();
  }
  throw Error("DOM pagination timed out");
}
const findButton = (root, text) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === text);
function choose(input, value, window) {
  for (const option of input.querySelectorAll("option")) {
    if (option.value === value) option.setAttribute("selected", "");
    else option.removeAttribute("selected");
  }
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
}
async function dom(t, transport) {
  const { document, window } = parseHTML(
      await fs.readFile(new URL("./index.html", import.meta.url), "utf8"),
    ),
    prior = { document: globalThis.document, window: globalThis.window };
  globalThis.document = document;
  globalThis.window = window;
  const dialog = document.getElementById("confirm");
  Object.defineProperty(dialog, "open", {
    get: () => dialog.hasAttribute("open"),
  });
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new window.Event("close"));
  };
  const app = startConsole({ fetchImpl: transport });
  t.after(() => {
    app.logout();
    if (prior.document === undefined) delete globalThis.document;
    else globalThis.document = prior.document;
    if (prior.window === undefined) delete globalThis.window;
    else globalThis.window = prior.window;
  });
  const $ = (id) => document.getElementById(id),
    section = (label) =>
      document.querySelector(`section[aria-label="${label}分页"]`),
    control = (label) =>
      [...document.querySelectorAll("label")]
        .find((n) => n.textContent.startsWith(label))
        ?.querySelector("input,select");
  async function login(token) {
    $("token").value = token;
    $("login").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
    await until(
      () =>
        !$("workspace").hidden && !findButton($("navigation"), "模块").disabled,
    );
  }
  async function navigate(title) {
    findButton($("navigation"), title).click();
    await until(
      () =>
        !findButton($("navigation"), title).disabled &&
        !$("content").textContent.includes("正在读取服务端"),
    );
  }
  async function loadAll(label) {
    for (let n = 0; n < 20; n++) {
      const box = section(label);
      if (findButton(box, label + "已全部加载")) return;
      const more = findButton(box, "加载更多" + label);
      assert.ok(more, box.textContent.slice(-200));
      more.click();
      await until(() => !findButton(box, "正在加载" + label));
    }
    throw Error("Too many pages");
  }
  return {
    document,
    window,
    app,
    $,
    section,
    control,
    login,
    navigate,
    loadAll,
    dialog,
  };
}
test("real console DOM + HTTP + SQLite exposes >500 uploads/artifacts, draft choices, comparison and channel/rollback selectors", async (t) => {
  const s = await paginationFixture(t, 505),
    proxy = createConsoleServer({ target: s.base });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${proxy.address().port}`,
    requests = [];
  t.after(async () => {
    proxy.closeIdleConnections();
    await new Promise((r) => proxy.close(r));
  });
  const d = await dom(t, (url, options) => {
    requests.push({
      url,
      method: options.method,
      value:
        typeof options.body === "string" ? JSON.parse(options.body) : undefined,
    });
    return fetch(origin + url, options);
  });
  await d.login(s.config.bootstrapToken);
  await d.navigate("上传");
  await d.loadAll("上传");
  assert.equal(d.section("上传").querySelectorAll("table tr").length, 506);
  await d.navigate("制品与门禁");
  await d.loadAll("制品");
  assert.equal(d.section("制品").querySelectorAll("article").length, 505);
  await d.navigate("发布组合");
  const firstCheck = d
    .section("可选制品")
    .querySelector("input[type=checkbox]");
  firstCheck.checked = true;
  firstCheck.dispatchEvent(new d.window.Event("change"));
  const selectedName = firstCheck.getAttribute("aria-label");
  await d.loadAll("可选制品");
  assert.ok(
    d.section("可选制品").querySelector(`input[aria-label="${selectedName}"]`)
      .checked,
  );
  await d.loadAll("发布");
  assert.equal(d.section("发布").querySelectorAll("article").length, 505);
  assert.equal(d.control("对比基线").querySelectorAll("option").length, 505);
  const ids = [...s.seeds].map((r) => r.releaseId).sort(),
    old = ids[0],
    target = ids.at(-1);
  choose(d.control("对比基线"), old, d.window);
  const card = [...d.section("发布").querySelectorAll("article")].find(
    (n) => n.querySelector("code")?.textContent === target,
  );
  findButton(card, "查看变更").click();
  await until(
    () =>
      requests.some((r) => r.url.endsWith("/diff")) &&
      !findButton(card, "查看变更").disabled,
  );
  assert.equal(
    requests.find((r) => r.url.endsWith("/diff")).value.baseReleaseId,
    old,
  );
  for (const input of d
    .section("可选制品")
    .querySelectorAll("input[type=checkbox]")) {
    input.checked = false;
    input.dispatchEvent(new d.window.Event("change"));
  }
  const oldestArtifact = [...s.seeds].sort((a, b) =>
      a.artifactId < b.artifactId ? -1 : 1,
    )[0],
    oldCheck = d
      .section("可选制品")
      .querySelector(
        `input[aria-label="android a ${oldestArtifact.envelope.manifest.moduleVersion}"]`,
      );
  oldCheck.checked = true;
  oldCheck.dispatchEvent(new d.window.Event("change"));
  d.control("CI 构建来源").value = "DOM historical artifact draft";
  findButton(d.document, "审查并创建草稿").click();
  await until(() => d.dialog.open);
  d.dialog.returnValue = "confirm";
  d.dialog.close();
  await until(
    () =>
      requests.some(
        (r) => r.method === "POST" && r.url.endsWith("/releases"),
      ) &&
      !!findButton(d.document, "审查并创建草稿") &&
      !findButton(d.document, "审查并创建草稿").disabled,
  );
  assert.equal(
    requests.find((r) => r.method === "POST" && r.url.endsWith("/releases"))
      .value.variants.android.artifacts.a,
    oldestArtifact.artifactId,
  );
  // The earliest channel pointer (generation 1) is outside the legacy 500 cap.
  await d.navigate("渠道与灰度");
  await d.loadAll("渠道可选发布");
  assert.equal(
    d.control("目标已发布组合").querySelectorAll("option").length,
    2,
  );
  assert.ok(
    ![...d.control("历史回滚目标").querySelectorAll("option")].some(
      (o) => o.value === s.seeds[0].releaseId,
    ),
  );
  await d.loadAll("渠道历史");
  assert.ok(
    [...d.control("历史回滚目标").querySelectorAll("option")].some(
      (o) => o.value === s.seeds[0].releaseId,
    ),
  );
  choose(d.control("历史回滚目标"), s.seeds[0].releaseId, d.window);
  assert.equal(d.control("历史回滚目标").value, s.seeds[0].releaseId);
  assert.ok(
    !requests.some((r) => /\/promote$|\/rollback$|\/publish$/.test(r.url)),
    "browsing and selecting must not mutate publication",
  );
});

function pagerDOM(t) {
  const { document } = parseHTML("<html><body></body></html>"),
    prior = globalThis.document;
  globalThis.document = document;
  t.after(() => {
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  });
  return document;
}
const page = (rows, nextCursor) => ({
  releases: rows.map((releaseId) => ({ releaseId })),
  page: { limit: 100, nextCursor },
});
test("actual pager DOM coalesces double events, retries the same failed cursor, deduplicates rows and rejects a repeated cursor", async (t) => {
  const document = pagerDOM(t),
    calls = [];
  let complete;
  const replies = [
    page(["r1"], "c1"),
    Error("transient"),
    page(["r1", "r2"], "c2"),
    page(["r3"], "c2"),
  ];
  const pager = pagedHistory({
    client: {
      request: async (route) => {
        calls.push(route);
        const value = replies.shift();
        if (value instanceof Error) throw value;
        if (calls.length === 3) await new Promise((r) => (complete = r));
        return value;
      },
    },
    route: "/releases",
    field: "releases",
    identity: (r) => r.releaseId,
    label: "测试发布",
    isCurrent: () => true,
    render: (rows) => node("div", rows.map((r) => r.releaseId).join(",")),
  });
  document.body.append(pager.element);
  t.after(() => pager.dispose());
  await pager.load();
  await pager.load();
  assert.match(pager.element.textContent, /transient/);
  const retry = pager.load(),
    duplicate = pager.load();
  assert.equal(calls.length, 3);
  complete();
  await Promise.all([retry, duplicate]);
  assert.deepEqual(
    pager.rows.map((r) => r.releaseId),
    ["r1", "r2"],
  );
  assert.equal(calls[1], calls[2]);
  await pager.load();
  assert.match(pager.element.textContent, /游标未前进/);
  assert.deepEqual(
    pager.rows.map((r) => r.releaseId),
    ["r1", "r2"],
  );
});
test("actual pager TTL clears old rows/cursor and explicitly offers a fresh traversal", async (t) => {
  const document = pagerDOM(t),
    calls = [];
  let n = 0;
  const pager = pagedHistory({
    client: {
      request: async (route) => {
        calls.push(route);
        if (++n === 2)
          throw Object.assign(Error("cursor-expired"), { status: 410 });
        return page([n === 1 ? "old" : "fresh"], "next-" + n);
      },
    },
    route: "/releases",
    field: "releases",
    identity: (r) => r.releaseId,
    label: "过期发布",
    isCurrent: () => true,
    render: (rows) => node("div", rows.map((r) => r.releaseId).join(",")),
  });
  document.body.append(pager.element);
  t.after(() => pager.dispose());
  await pager.load();
  await pager.load();
  assert.deepEqual(pager.rows, []);
  assert.match(pager.element.textContent, /游标已过期，旧页已清除/);
  await pager.load(true);
  assert.deepEqual(
    pager.rows.map((r) => r.releaseId),
    ["fresh"],
  );
  assert.equal(calls[2], "/releases?limit=100");
});
test("missing/bad paging metadata cannot silently claim complete history", async (t) => {
  const document = pagerDOM(t);
  for (const value of [
    { releases: [{ releaseId: "r1" }] },
    { releases: [{ releaseId: "r1" }], page: { limit: 0, nextCursor: null } },
    { releases: [], page: { limit: 100, nextCursor: "spurious" } },
    {
      releases: [{ releaseId: "r1" }, { releaseId: "r2" }],
      page: { limit: 1, nextCursor: null },
    },
  ]) {
    const pager = pagedHistory({
      client: { request: async () => value },
      route: "/releases",
      field: "releases",
      identity: (r) => r.releaseId,
      label: "合同发布",
      isCurrent: () => true,
      render: (rows) => node("div", rows.map((r) => r.releaseId).join(",")),
    });
    document.body.append(pager.element);
    await pager.load();
    assert.match(pager.element.textContent, /分页响应无效/);
    assert.deepEqual(pager.rows, []);
    assert.ok(!pager.element.textContent.includes("已到末页"));
    pager.dispose();
  }
});
test("real console scope switch aborts a late history page; old rows and nextCursor never merge and saved old controls issue no new request", async (t) => {
  const s = await paginationFixture(t, 3),
    proxy = createConsoleServer({ target: s.base });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  t.after(async () => {
    proxy.closeIdleConnections();
    await new Promise((r) => proxy.close(r));
  });
  let late,
    oldSignal,
    held = false;
  const requests = [];
  const d = await dom(t, async (url, options) => {
    requests.push(url);
    const response = await fetch(
      origin +
        url.replace("/staging/releases?limit=100", "/staging/releases?limit=1"),
      options,
    );
    if (
      url.includes("/staging/releases?") &&
      url.includes("cursor=") &&
      !held
    ) {
      held = true;
      const data = await response.json();
      oldSignal = options.signal;
      return new Promise(
        (resolve) =>
          (late = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                ...data,
                page: { limit: 100, nextCursor: "late-stale-cursor" },
              }),
            })),
      );
    }
    return response;
  });
  await d.login(s.config.bootstrapToken);
  await d.navigate("发布组合");
  findButton(d.section("发布"), "加载更多发布").click();
  await until(() => late);
  choose(d.$("environment"), "production", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "app / production" &&
      d.section("发布"),
  );
  assert.equal(oldSignal.aborted, true);
  late();
  await pause();
  await pause();
  assert.equal(d.section("发布").querySelectorAll("article").length, 0);
  assert.ok(!d.$("content").textContent.includes("late-stale-cursor"));
  // Save a live control, then change scope again. Detached callbacks must not start a fresh scoped request.
  const oldReset = findButton(d.section("发布"), "重新读取发布"),
    before = requests.length;
  choose(d.$("environment"), "staging", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "app / staging" && d.section("发布"),
  );
  const after = requests.length;
  oldReset.dispatchEvent(new d.window.Event("click"));
  await pause();
  assert.equal(requests.length, after);
  assert.ok(after > before);
});
