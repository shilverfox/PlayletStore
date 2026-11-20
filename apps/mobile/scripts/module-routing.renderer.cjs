const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let profile = 'internal-tools';
jest.mock('react-native', () => ({
  Text: 'Text',
  View: 'View',
  ScrollView: 'ScrollView',
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
}));
jest.mock('react-error-boundary', () => ({
  ErrorBoundary: ({ children }) => children,
}));
jest.mock('../src/foundation/HostSiteContext', () => ({
  useHostSite: () => ({ profile }),
}));
jest.mock('../src/foundation/HostContext', () => ({
  useHostServices: () => ({
    profile,
    sessionRequired: profile === 'business' || profile === 'internal-tools',
  }),
}));
for (const name of ['BootHost', 'UpgradeBoundary', 'DebugHost', 'ReleaseHost'])
  jest.doMock('../src/foundation/' + name, () => ({
    __esModule: true,
    default: ({ children }) =>
      React.createElement('Wrapper', { kind: name }, children),
  }));
jest.mock('../src/foundation/FoundationUIEntry', () => ({
  __esModule: true,
  default: () => null,
}));
const probes = [
  'ConfigDiagnostics',
  'ConnectivityDiagnostics',
  'CoreDiagnostics',
  'FileDiagnostics',
  'HostDiagnostics',
  'ImageDiagnostics',
  'ImageIdentityDiagnostics',
  'InstallationDiagnostics',
  'IntegrityDiagnostics',
  'ManagedSessionDiagnostics',
  'NativeNetworkDiagnostics',
  'NetworkDiagnostics',
  'ObservabilityDiagnostics',
  'PermissionsDiagnostics',
  'ScopedImageDiagnostics',
  'SessionDiagnostics',
  'SessionNetworkDiagnostics',
  'TransferDiagnostics',
  'UpgradeDiagnostics',
  'StaticModuleHost',
];
for (const name of probes)
  jest.doMock('../src/foundation/' + name, () => ({
    __esModule: true,
    default: () => React.createElement('Probe', { kind: name }),
  }));
const ModuleLab = require('../src/foundation/ModuleLab').default;
let renderer;
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  renderer = undefined;
});
async function render(props = {}) {
  await act(async () => {
    renderer = create(React.createElement(ModuleLab, props));
  });
  return renderer.root.findAllByType('Probe').map((n) => n.props.kind);
}
it('managed internal-tools mounts module consumers without raw account/storage/image probes', async () => {
  profile = 'internal-tools';
  expect(await render()).toEqual([
    'ImageDiagnostics',
    'ManagedSessionDiagnostics',
    'StaticModuleHost',
  ]);
});
it('business has only signed release fallback, with no unsigned static or installation probes', async () => {
  profile = 'business';
  expect(await render()).toEqual([]);
  expect(JSON.stringify(renderer.toJSON())).toContain(
    'Signed release required',
  );
});
it('core identity producer owns the single attach and runs no secure config or host probe', async () => {
  profile = 'diagnostic-producer';
  expect(
    await render({ diagnostic: 'core', sessionDiagnosticRequested: true }),
  ).toEqual(['SessionDiagnostics']);
});
it.each(['session-network', 'image-identity'])(
  'keeps %s producer isolated',
  async (diagnostic) => {
    profile = 'diagnostic-producer';
    expect(await render({ diagnostic })).toEqual([
      diagnostic === 'session-network'
        ? 'SessionNetworkDiagnostics'
        : 'ImageIdentityDiagnostics',
    ]);
  },
);
it.each([
  ['business', 'core', false],
  ['internal-tools', 'images', false],
  ['diagnostic-services', 'session-network', false],
  ['diagnostic-producer', 'all', false],
])(
  'blocks mismatched profile %s / route %s',
  async (selected, diagnostic, sessionDiagnosticRequested) => {
    profile = selected;
    expect(await render({ diagnostic, sessionDiagnosticRequested })).toEqual(
      [],
    );
    expect(JSON.stringify(renderer.toJSON())).toContain(
      'diagnostic profile mismatch',
    );
  },
);
it('explicit legacy diagnostic-services retains the independent raw probes', async () => {
  profile = 'diagnostic-services';
  const actual = await render();
  expect(actual).toContain('InstallationDiagnostics');
  expect(actual).toContain('ScopedImageDiagnostics');
  expect(actual).toContain('HostDiagnostics');
  expect(actual).not.toContain('SessionDiagnostics');
});
