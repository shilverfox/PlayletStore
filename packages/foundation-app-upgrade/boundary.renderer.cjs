const React = require("react");
const { create, act } = require("react-test-renderer");
jest.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
}));
jest.mock("../../apps/mobile/src/foundation/HostContext", () => ({
  useHostServices: jest.fn(),
}));
const {
  useHostServices,
} = require("../../apps/mobile/src/foundation/HostContext");
const Boundary =
  require("../../apps/mobile/src/foundation/UpgradeBoundary").default;
const {
  createUpgradeAdmission,
} = require("../../apps/mobile/src/foundation/upgrade-admission");
const { createUpgradeController } = require("./src/index.ts");
const { catalog, policy, policyFeatures } = require("./src/schema.ts");
global.IS_REACT_ACT_ENVIRONMENT = true;
const scope = {
  appId: "app",
  environment: "development",
  channel: "internal",
  platform: "ios",
  runtimeId: "r1",
  audienceId: "internal",
};
const compiled = catalog({
  targets: [
    {
      id: "internal-ios",
      ...scope,
      runtimeId: undefined,
      audienceId: undefined,
      binaryAppId: "com.example.host",
      distribution: "internal",
      uri: "https://example.com/",
      label: "系统测试页",
    },
  ].map(({ runtimeId, audienceId, ...target }) => target),
  reasons: { compatibility: "宿主兼容性" },
});
const trees = [],
  clients = [],
  admissions = [];
function fixture(mandatory = false) {
  let revision = 1;
  const features = (required) =>
    policyFeatures(
      policy(
        {
          minimumVersion: required ? "2" : "1",
          recommendedVersion: "2",
          minimumBuild: 0,
          recommendedBuild: 2,
          targetId: "internal-ios",
          reasonId: "compatibility",
        },
        compiled,
        scope,
      ),
    );
  let state = {
    scope,
    status: "fresh",
    revision,
    expiresAt: Date.now() + 60000,
    disabledModules: [],
    features: features(mandatory),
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
      appId: "com.example.host",
      platform: "ios",
      hostVersion: "1",
      buildId: "1",
    },
    expectedHostAppId: "com.example.host",
  });
  const admission = createUpgradeAdmission(client);
  clients.push(client);
  admissions.push(admission);
  return {
    client,
    admission,
    change(required) {
      state = { ...state, revision: ++revision, features: features(required) };
      for (const fn of [...listeners]) fn(state);
    },
    unavailable() {
      state = { ...state, status: "storage-error" };
      for (const fn of [...listeners]) fn(state);
    },
  };
}
function child() {
  const counters = { mount: 0, unmount: 0 };
  function Work() {
    React.useEffect(() => {
      counters.mount++;
      return () => {
        counters.unmount++;
      };
    }, []);
    return React.createElement("Business");
  }
  return { Work, counters };
}
async function mount(element) {
  let tree;
  await act(async () => {
    tree = create(element);
  });
  trees.push(tree);
  return tree;
}
afterEach(async () => {
  await act(async () => {
    for (const tree of trees.splice(0)) tree.unmount();
  });
  for (const admission of admissions.splice(0)) admission.dispose();
  for (const client of clients.splice(0)) client.dispose();
});
test("actual boundary mandatory never mounts business effects; initially blocked realm may enter after compatible revision", async () => {
  const m = fixture(true),
    c = child();
  useHostServices.mockReturnValue({ upgradeRequired: true, upgrade: m });
  const tree = await mount(
    React.createElement(Boundary, null, React.createElement(c.Work)),
  );
  expect(c.counters.mount).toBe(0);
  expect(tree.root.findAllByType("Business")).toHaveLength(0);
  await act(async () => m.change(false));
  expect(c.counters.mount).toBe(1);
});
test("actual boundary withdrawal unmounts business and compatible refresh cannot resurrect entered realm", async () => {
  const m = fixture(),
    c = child();
  useHostServices.mockReturnValue({ upgradeRequired: true, upgrade: m });
  const tree = await mount(
    React.createElement(Boundary, null, React.createElement(c.Work)),
  );
  expect(c.counters.mount).toBe(1);
  await act(async () => m.change(true));
  expect(c.counters.unmount).toBe(1);
  expect(tree.root.findAllByType("Business")).toHaveLength(0);
  await act(async () => m.change(false));
  expect(c.counters.mount).toBe(1);
  expect(m.admission.snapshot().restartRequired).toBe(true);
});
test("actual boundary source failure unmounts and unavailable service cannot pass required gate", async () => {
  const m = fixture(),
    c = child();
  useHostServices.mockReturnValue({ upgradeRequired: true, upgrade: m });
  const tree = await mount(
    React.createElement(Boundary, null, React.createElement(c.Work)),
  );
  await act(async () => m.unavailable());
  expect(c.counters.unmount).toBe(1);
  useHostServices.mockReturnValue({ upgradeRequired: true });
  await act(async () =>
    tree.update(
      React.createElement(Boundary, null, React.createElement(c.Work)),
    ),
  );
  expect(c.counters.mount).toBe(1);
  expect(JSON.stringify(tree.toJSON())).toContain("升级策略无法验证");
});
test("actual recovery button closes only business while recovery UI placed outside remains mounted", async () => {
  const m = fixture(),
    c = child();
  useHostServices.mockReturnValue({ upgradeRequired: true, upgrade: m });
  const tree = await mount(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(Boundary, null, React.createElement(c.Work)),
      React.createElement("BuiltInRecovery"),
    ),
  );
  const recovery = tree.root
    .findAllByType("Pressable")
    .find((p) =>
      p.findAllByType("Text").some((t) => t.props.children === "进入恢复入口"),
    );
  await act(async () => recovery.props.onPress());
  expect(c.counters.unmount).toBe(1);
  expect(tree.root.findAllByType("BuiltInRecovery")).toHaveLength(1);
});
