// Actual app callers, theme owner and i18next. Native primitives/navigation and
// already-ready Host services are explicit models; this is not device evidence.
const React = require('react');
const {create, act} = require('react-test-renderer');
const {createInstance} = require('i18next');
const {I18nextProvider, initReactI18next} = require('react-i18next');
jest.mock('react-native', () => ({
  View:'View', Text:'Text', Pressable:'Pressable', TextInput:'TextInput',
  Modal:'Modal', ActivityIndicator:'ActivityIndicator', ScrollView:'ScrollView',
  KeyboardAvoidingView:'KeyboardAvoidingView', Image:'Image',
  I18nManager:{isRTL:false}, Platform:{OS:'ios'},
  FlatList: props => require('react').createElement('FlatList', props,
    props.ListHeaderComponent,
    !props.data.length && props.ListEmptyComponent,
    ...props.data.map(item => require('react').createElement('View',
      {key:props.keyExtractor(item)}, props.renderItem({item}))),
    props.ListFooterComponent),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider:'SafeAreaProvider', SafeAreaView:'SafeAreaView',
}));
jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    NavigationContainer:props => React.createElement('NavigationContainer',props,props.children),
    useNavigation:() => mockNavigation,
    DefaultTheme:{colors:{background:'#fff'}}, DarkTheme:{colors:{background:'#000'}},
  };
});
jest.mock('@react-navigation/stack', () => ({
  createStackNavigator:() => ({
    Navigator:props => require('react').createElement('Navigator',props,props.children),
    Screen:props => require('react').createElement('Screen',props,
      props.name === 'startup' ? require('react').createElement(props.component) : null),
  }),
}));
jest.mock('@/foundation/HostContext', () => ({useHostServices:() => mockHost}));
jest.mock('@/foundation/ModuleLab', () => ({
  __esModule:true,
  default:() => {
    const React = require('react');
    const [value,setValue] = React.useState('retained');
    React.useEffect(() => {mockLabMounts++; return () => {mockLabUnmounts++;};},[]);
    return React.createElement('LabState',{value,setValue});
  },
}));
const {ThemeProvider} = require('../../apps/mobile/src/theme/index.ts');
const {HostSiteProvider} = require('../../apps/mobile/src/foundation/HostSiteContext.tsx');
const {Paths} = require('../../apps/mobile/src/navigation/paths.ts');
const Entry = require('../../apps/mobile/src/foundation/FoundationUIEntry.tsx').default;
const Screen = require('../../apps/mobile/src/foundation/FoundationUIScreen.tsx').default;
const Application = require('../../apps/mobile/src/navigation/Application.tsx').default;
const {useTheme} = require('../../apps/mobile/src/theme/index.ts');
const en = require('../../apps/mobile/src/translations/en-EN.json');
const fr = require('../../apps/mobile/src/translations/fr-FR.json');
let mockNavigation, mockHost, mockLabMounts, mockLabUnmounts;
const appInfo = Object.freeze({appId:'com.fixture',hostVersion:'1',buildId:'local-ui',
  runtimeId:'ios:fixture',platform:'ios',systemVersion:'18',apiVersion:'1',
  language:'en-US',timeZone:'UTC',screen:{width:320,height:568,scale:2},
  capabilities:['network','images','files','storage','routing']});
const trees=[];
global.IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(() => {
  mockNavigation={navigate:jest.fn(),goBack:jest.fn()};
  mockHost={profile:'internal-tools',appInfo};
  mockLabMounts=0; mockLabUnmounts=0;
  const error=console.error;
  jest.spyOn(console,'error').mockImplementation((...args) => {
    if(typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
    error(...args);
  });
});
afterEach(async () => {
  await act(async () => trees.splice(0).forEach(t => t.unmount()));
  jest.restoreAllMocks();
});
async function render(child, profile='internal-tools') {
  const i18n=createInstance();
  await i18n.use(initReactI18next).init({lng:'en-EN',fallbackLng:'fr-FR',
    resources:{'en-EN':en,'fr-FR':fr},defaultNS:'boilerplate',initImmediate:false});
  const values=new Map();
  const storage={getString:key => values.get(key),set:(key,value) => values.set(key,value)};
  let tree;
  await act(async () => {tree=create(React.createElement(I18nextProvider,{i18n},
    React.createElement(ThemeProvider,{storage},
      React.createElement(HostSiteProvider,{profile},child))));});
  trees.push(tree);return {tree,i18n,values};
}
const text=tree => JSON.stringify(tree.root.findAllByType('Text').map(n => n.props.children));
const button=(tree,label) => tree.root.findAllByType('Pressable')
  .find(n => n.props.accessibilityLabel===label);
async function press(tree,label) {
  const target=button(tree,label);expect(target).toBeDefined();
  await act(async () => {await target.props.onPress();});
}
const screenProps=info => ({navigation:mockNavigation,
  route:{key:'ui-screen-1',name:Paths.FoundationUI,params:{appInfo:info}}});
test('ready internal entry forwards only public Host appInfo through the typed route',async () => {
  const {tree}=await render(React.createElement(Entry));
  await press(tree,en.foundation_ui.screen.open);
  expect(mockNavigation.navigate).toHaveBeenCalledWith(Paths.FoundationUI,{appInfo});
  expect(Object.keys(mockNavigation.navigate.mock.calls[0][1])).toEqual(['appInfo']);
});
test('business and producer profiles expose no entry; direct business screen is blocked',async () => {
  for(const profile of ['business','diagnostic-producer']) {
    mockHost={profile,appInfo};
    const {tree}=await render(React.createElement(Entry),profile);
    expect(tree.root.findAllByType('Pressable')).toHaveLength(0);
  }
  const {tree}=await render(React.createElement(Screen,screenProps(appInfo)),'business');
  expect(text(tree)).toContain(en.foundation_ui.screen.blocked);
  expect(tree.root.findAllByType('FlatList')).toHaveLength(0);
});
test('actual screen pages only public declarations and puts controls/form in a single scroll header',async () => {
  const {tree}=await render(React.createElement(Screen,screenProps(appInfo)));
  const list=tree.root.findByType('FlatList');
  expect(list.props.data.map(x => x.label)).toEqual(['com.fixture','1','local-ui','ios']);
  expect(list.findAllByType('TextInput')).toHaveLength(1);
  expect(button(tree,en.foundation_ui.screen.back).parent).toBeDefined();
  expect(list.findAllByType('Pressable').some(n => n.props.accessibilityLabel===en.foundation_ui.screen.back)).toBe(true);
  expect(tree.root.findAllByType('ScrollView')).toHaveLength(0);
  await press(tree,en.foundation_ui.messages.loadMore);
  expect(tree.root.findByType('FlatList').props.data.map(x => x.label)).toContain('ios:fixture');
  await press(tree,en.foundation_ui.screen.back);
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});
test('actual screen heading, theme, language and RTL preview stay controlled by existing owners',async () => {
  const {tree,i18n,values}=await render(React.createElement(Screen,screenProps(appInfo)));
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('My heading'));
  await press(tree,en.foundation_ui.labels.submit);
  expect(text(tree)).toContain('My heading');
  await press(tree,en.foundation_ui.screen.theme);
  expect(values.get('theme')).toBe('dark');
  expect(text(tree)).toContain('My heading');
  await press(tree,`${en.foundation_ui.screen.direction}: ltr`);
  expect(text(tree)).toContain(en.foundation_ui.screen.rtlRestart);
  await act(async () => {await i18n.changeLanguage('fr-FR');});
  expect(text(tree)).toContain(fr.foundation_ui.screen.appSnapshot);
  expect(text(tree)).toContain('My heading');
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
});
test('malformed route snapshot is refused before paging',async () => {
  const {tree}=await render(React.createElement(Screen,screenProps({...appInfo,privateToken:'forbidden'})));
  expect(text(tree)).toContain(en.foundation_ui.screen.blocked);
  expect(tree.root.findAllByType('FlatList')).toHaveLength(0);
  const missing=screenProps(appInfo);delete missing.route.params;
  const empty=await render(React.createElement(Screen,missing));
  expect(text(empty.tree)).toContain(en.foundation_ui.screen.blocked);
  expect(empty.tree.root.findAllByType('FlatList')).toHaveLength(0);
});
test('actual screen requests the packaged native family only for the separate Latin sample',async () => {
  const {tree}=await render(React.createElement(Screen,screenProps(appInfo)));
  const sample=tree.root.findAllByType('Text').find(n => n.props.children==='Foundation ABC 012345');
  expect(sample.props.style.fontFamily).toBe('StintUltraCondensed-Regular');
  expect(sample.props.allowFontScaling).toBe(true);
  expect(text(tree)).not.toContain(en.foundation_ui.labels.fontPending);
  const localizedTitle=tree.root.findAllByType('Text').find(n => n.props.children===en.foundation_ui.labels.title);
  expect(localizedTitle.props.style.fontFamily).toBeUndefined();
});
test('actual Application and ThemeProvider keep navigator child state across theme changes',async () => {
  function Change(){const theme=useTheme();return React.createElement('ChangeTheme',{run:() => theme.changeTheme('dark')});}
  const {tree}=await render(React.createElement(React.Fragment,null,
    React.createElement(Change),React.createElement(Application,{diagnostic:'all'})));
  expect(tree.root.findAllByType('Screen').map(n => n.props.name)).toContain(Paths.FoundationUI);
  await act(async () => tree.root.findByType('LabState').props.setValue('existing-state'));
  await act(async () => tree.root.findByType('ChangeTheme').props.run());
  expect(tree.root.findByType('LabState').props.value).toBe('existing-state');
  expect(mockLabMounts).toBe(1);expect(mockLabUnmounts).toBe(0);
});
test('actual Application omits the UI route for business profile',async () => {
  const {tree}=await render(React.createElement(Application,{diagnostic:'all'}),'business');
  expect(tree.root.findAllByType('Screen').map(n => n.props.name)).not.toContain(Paths.FoundationUI);
});
