jest.mock('react-native-mmkv', () => ({ createMMKV: require('react-native-mmkv/lib/createMMKV/createMockMMKV').createMockMMKV }));
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
import './src/tests/__mocks__/libs';
import './src/tests/__mocks__/getAssetsContext';
