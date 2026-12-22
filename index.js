import './src/shims/expo-polyfill';
import { AppRegistry } from 'react-native';
import App from './App';
import appConfig from './app.json';
import { registerCustomerBackgroundNotificationHandler } from './apps/customer/src/notifications/notificationService';

registerCustomerBackgroundNotificationHandler();

const appName = appConfig.name || appConfig.expo?.name || 'ServenticaApp';

// Register standard bare React Native component names
AppRegistry.registerComponent('ServenticaApp', () => App);
if (appName !== 'ServenticaApp') {
  AppRegistry.registerComponent(appName, () => App);
}

// Register for Expo Go client (which expects the "main" app key)
AppRegistry.registerComponent('main', () => App);


