/**
 * @format
 */

import { AppRegistry } from 'react-native';
import notifee from '@notifee/react-native';
import App from './App';
import { name as appName } from './app.json';

// notifee 要求注册后台事件处理器（否则后台收到通知会警告）。
// 点按通知本身即打开 App，深链逻辑在 HomeScreen 处理，这里无需额外动作。
notifee.onBackgroundEvent(async () => {});

AppRegistry.registerComponent(appName, () => App);
