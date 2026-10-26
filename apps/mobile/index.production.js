import 'react-native-url-polyfill/auto';
import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import ProductionApp from './src/production/ProductionApp';

AppRegistry.registerComponent(appName, () => ProductionApp);
