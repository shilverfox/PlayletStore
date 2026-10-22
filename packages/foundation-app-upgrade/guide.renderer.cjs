const React = require("react");
const { create, act } = require("react-test-renderer");
jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
}));
const { UpgradeGuide } = require("./src/UpgradeGuide.tsx");
const { createUpgradeController } = require("./src/index.ts");
const { catalog, policy, policyFeatures } = require("./src/schema.ts");
global.IS_REACT_ACT_ENVIRONMENT = true;
const scope = {
  appId: "app",
  environment: "development",
  channel: "internal",
  platform: "ios",
  runtimeId: "r1",
  audienceId: "synthetic",
};
const compiled = catalog({
  targets: [
    {
      id: "internal-ios",
      appId: "app",
      binaryAppId: "com.boilerplate",
      environment: "development",
      channel: "internal",
      platform: "ios",
      distribution: "internal",
      uri: "https://releases.example.invalid/ios",
      label: "内部安装页",
    },
  ],
  reasons: { compatibility: "需要新宿主" },
});
const optional = {
  minimumVersion: "1.0",
  recommendedVersion: "2",
  minimumBuild: 1,
  recommendedBuild: 2,
  targetId: "internal-ios",
  reasonId: "compatibility",
};
let clients = [],
  trees = [];
function fixture(minimumVersion = "2", extra = {}) {
  let state = {
    scope,
    status: "fresh",
    revision: 1,
    expiresAt: Date.now() + 60000,
    disabledModules: [],
    features: policyFeatures(
      policy({ ...optional, minimumVersion }, compiled, scope),
    ),
  };
  const listeners = new Set();
  const source = {
    scopeKey: "a".repeat(64),
    snapshot: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async refresh() {
      return state;
    },
  };
  const client = createUpgradeController({
    scope,
    source,
    expectedScopeKey: source.scopeKey,
    catalog: compiled,
    host: {
      appId: "com.boilerplate",
      platform: "ios",
      hostVersion: "1.0",
      buildId: "1",
    },
    expectedHostAppId: "com.boilerplate",
    ...extra,
  });
  clients.push(client);
  return {
    client,
    set(next) {
      state = { ...state, ...next };
      for (const fn of listeners) fn(state);
    },
  };
}
async function render(client, recovery = jest.fn()) {
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(UpgradeGuide, { client, onRecovery: recovery }),
    );
  });
  trees.push(tree);
  return { tree, recovery };
}
const text = (tree) => JSON.stringify(tree.toJSON());
function button(tree, label) {
  const target = tree.root
    .findAllByType("Pressable")
    .find((node) =>
      JSON.stringify(
        node.findAllByType("Text").map((n) => n.props.children),
      ).includes(label),
    );
  if (!target) throw Error("Missing actual button: " + label);
  return target;
}
afterEach(async () => {
  await act(async () => {
    trees.forEach((t) => t.unmount());
    clients.forEach((c) => c.dispose());
  });
  trees = [];
  clients = [];
  jest.useRealTimers();
});
test("mandatory actual UI preserves recovery, truthful unsupported, and never offers downgrade through defer", async () => {
  const f = fixture(),
    { tree, recovery } = await render(f.client);
  expect(text(tree)).toContain("需要升级应用");
  expect(text(tree)).not.toContain("稍后提醒");
  await act(async () => button(tree, "打开").props.onPress());
  expect(text(tree)).toContain("尚未提供");
  expect(f.client.canEnterModules()).toBe(false);
  await act(async () => button(tree, "进入恢复入口").props.onPress());
  expect(recovery).toHaveBeenCalledTimes(1);
});
test("optional real defer button hides current recommendation until bounded timer; same-revision dismiss remains hidden", async () => {
  jest.useFakeTimers();
  const f = fixture("1.0", { deferMs: 20 }),
    { tree } = await render(f.client);
  await act(async () => button(tree, "稍后提醒").props.onPress());
  expect(tree.toJSON()).toBe(null);
  expect(f.client.canEnterModules()).toBe(true);
  await act(async () => jest.advanceTimersByTime(21));
  expect(text(tree)).toContain("有可用的新版本");
  await act(async () => button(tree, "本次暂不升级").props.onPress());
  expect(tree.toJSON()).toBe(null);
  await act(async () => f.set({ revision: 2 }));
  expect(text(tree)).toContain("有可用的新版本");
});
test("actual cancel-open button prevents late acknowledgement and keeps mandatory admission closed", async () => {
  let resolve;
  const physical = new Promise((r) => {
      resolve = r;
    }),
    f = fixture("2", { openAppStore: async () => physical }),
    { tree } = await render(f.client);
  await act(async () => button(tree, "打开").props.onPress());
  expect(text(tree)).toContain("正在请求打开");
  await act(async () => button(tree, "取消打开请求").props.onPress());
  await act(async () => resolve({ opened: true }));
  expect(text(tree)).not.toContain("系统已接受");
  expect(text(tree)).toContain("已取消打开请求");
  expect(text(tree)).not.toContain("upgrade-opening-cancelled");
  expect(f.client.snapshot().errorCode).toBe("upgrade-opening-cancelled");
  expect(f.client.canEnterModules()).toBe(false);
});
test("real opening failure and storage-error UI sanitize secret, allow retry/recovery and never imply installation", async () => {
  const f = fixture("2", {
      openAppStore: async () => {
        throw Error("Bearer REAL_SECRET");
      },
    }),
    { tree, recovery } = await render(f.client);
  await act(async () => button(tree, "打开").props.onPress());
  expect(text(tree)).toContain("暂时无法完成操作");
  expect(text(tree)).not.toContain("upgrade-opening-failed");
  expect(f.client.snapshot().errorCode).toBe("upgrade-opening-failed");
  expect(text(tree)).not.toContain("REAL_SECRET");
  await act(async () => f.set({ status: "storage-error" }));
  expect(text(tree)).toContain("升级策略暂不可用");
  expect(text(tree)).not.toContain("打开内部安装页");
  await act(async () => button(tree, "重试检查").props.onPress());
  await act(async () => button(tree, "进入恢复入口").props.onPress());
  expect(recovery).toHaveBeenCalledTimes(1);
  expect(f.client.canEnterModules()).toBe(false);
});
