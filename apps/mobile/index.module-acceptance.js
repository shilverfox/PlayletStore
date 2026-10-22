import 'react-native-url-polyfill/auto';
import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import ModuleAcceptanceRoot from './src/foundation/ModuleAcceptanceRoot';
AppRegistry.registerComponent(appName, () => ModuleAcceptanceRoot);
