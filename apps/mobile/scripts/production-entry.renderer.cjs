const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockConfiguration;
let mockHost;
let mockBootCalls;
let mockBusinessMounts;
let mockBusinessUnmounts;

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: 'View',
  Text: function MockNativeText(props) {
    const React = require('react');
    // Track an effect inside the actual ReadyHost subtree, not just text output.
    React.useEffect(() => {
      if (props.children !== 'Application ready') return;
      mockBusinessMounts++;
      return () => {
        mockBusinessUnmounts++;
      };
    }, []);
    return React.createElement('Text', props);
  },
}));
jest.mock('../src/production/host-config', () => ({
  get productionHostConfiguration() {
    return mockConfiguration;
  },
}));
jest.mock('../src/foundation/BootHostRuntime', () => ({
  __esModule: true,
  default: function MockBootAssembly({ children }) {
    mockBootCalls++;
    const React = require('react');
    const { HostContext } = require('../src/foundation/HostContext');
    return React.createElement(
      HostContext.Provider,
      { value: mockHost },
      children,
    );
  },
}));
jest.mock('@foundation/app-upgrade/UpgradeGuide', () => ({
  UpgradeGuide: () => require('react').createElement('UpgradeGuide'),
}));

// ProductionApp, UpgradeBoundary, HostSiteProvider, production configuration
// validation, HostContext and the admission state machine are all real modules.
const ProductionApp = require('../src/production/ProductionApp').default;
const {
  createUpgradeAdmission,
} = require('../src/foundation/upgrade-admission');
let tree;
let admissions;

function configuration() {
  return {
    runtimeIds: {
      android: 'android:sha256:' + 'a'.repeat(64),
      ios: 'ios:sha256:' + 'b'.repeat(64),
    },
    site: {
      environment: 'production',
      baseUrl: 'https://business.example.test/',
      authProvider: { validate: async () => {}, refresh: async () => {} },
      upgrade: {
        configuration: { enabled: true, scope: { environment: 'production' } },
        credentials: async () => {},
      },
    },
  };
}
function upgrade(initialAllowed) {
  let allowed = initialAllowed;
  const listeners = new Set();
  // Observable policy client substitutes only IO/policy input. Admission itself
  // decides entry, sticky restartRequired and how closure reaches the real UI.
  const client = {
    canEnterModules: () => allowed,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const admission = createUpgradeAdmission(client);
  admissions.push(admission);
  return {
    value: { client, admission },
    setAllowed(next) {
      allowed = next;
      for (const listener of [...listeners]) listener();
    },
  };
}
async function mount() {
  await act(async () => {
    tree = create(React.createElement(ProductionApp));
  });
}
function renderedText() {
  return JSON.stringify(tree.toJSON());
}
beforeEach(() => {
  tree = undefined;
  admissions = [];
  mockConfiguration = configuration();
  mockHost = {
    appInfo: { appId: 'org.example.production' },
    profile: 'business',
    upgradeRequired: true,
    upgrade: undefined,
    upgradeError: 'initialization-failed',
  };
  mockBootCalls = 0;
  mockBusinessMounts = 0;
  mockBusinessUnmounts = 0;
});
afterEach(async () => {
  if (tree)
    await act(async () => {
      tree.unmount();
    });
  for (const admission of admissions) admission.dispose();
});

test('configured upgrade initialization failure never mounts the production business subtree', async () => {
  await mount();
  expect(mockBootCalls).toBeGreaterThan(0);
  expect(mockBusinessMounts).toBe(0);
  expect(renderedText()).not.toContain('Application ready');
  expect(renderedText()).toContain('升级策略无法验证');
});

test('a real closed admission blocks production entry even when an upgrade service exists', async () => {
  const policy = upgrade(false);
  mockHost.upgrade = policy.value;
  await mount();
  expect(policy.value.admission.snapshot()).toEqual({
    canMount: false,
    restartRequired: false,
  });
  expect(mockBusinessMounts).toBe(0);
  expect(renderedText()).not.toContain('Application ready');
  expect(tree.root.findAllByType('UpgradeGuide')).toHaveLength(1);
});

test('admitted production entry marks entered and closure unmounts business without reopening the realm', async () => {
  const policy = upgrade(true);
  mockHost.upgrade = policy.value;
  await mount();
  expect(mockBusinessMounts).toBe(1);
  expect(mockBusinessUnmounts).toBe(0);
  expect(renderedText()).toContain('Application ready');
  // restartRequired only becomes true if the real boundary called markEntered.
  await act(async () => {
    policy.setAllowed(false);
  });
  expect(policy.value.admission.snapshot()).toEqual({
    canMount: false,
    restartRequired: true,
  });
  expect(mockBusinessUnmounts).toBe(1);
  expect(renderedText()).not.toContain('Application ready');
  expect(renderedText()).toContain('请重新启动应用');
  await act(async () => {
    policy.setAllowed(true);
  });
  expect(policy.value.admission.snapshot().canMount).toBe(false);
  expect(mockBusinessMounts).toBe(1);
  expect(renderedText()).not.toContain('Application ready');
});

test('missing business configuration does not boot or mount business', async () => {
  mockConfiguration = undefined;
  await mount();
  expect(mockBootCalls).toBe(0);
  expect(mockBusinessMounts).toBe(0);
  expect(renderedText()).toContain('Host configuration required');
});
