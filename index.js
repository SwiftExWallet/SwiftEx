/**
 * @format
 */
import './polyfills/abortSignal';
import 'react-native-url-polyfill/auto';
import './polyfills/textEncoding';
import './shim';
import 'react-native-get-random-values';
import { Buffer } from 'buffer';
global.Buffer = Buffer;
global.process = require('process');

import React, { useEffect, useState } from 'react';
import { AppRegistry, Platform, View } from 'react-native';
import { name as appName } from './app.json';
import { loadAppEnvironment } from './src/utilities/appEnvironment';
import messaging from '@react-native-firebase/messaging';
import { firebaseNotification } from './src/Dashboard/notifications/firebasePushMessages';
import notifee, { EventType } from '@notifee/react-native';
import { notePerpsAlertOpened, isPerpsAlert } from './src/perps/alerts/notificationRoute';
import { noteRwaOrderOpened } from './src/rwa/orders/orderNotifyRoute';
import { noteFundsOpened } from './src/perps/funds/fundsNotifyRoute';
// Any Perps liquidation push (foreground or background): send the alerts server a fresh snapshot.
// Loaded lazily so other pushes don't load the Perps code. Never throws.
const perpsPushSnapshot = async (remoteMessage) => {
  try {
    if (!isPerpsAlert(remoteMessage && remoteMessage.data)) return;
    await loadAppEnvironment();
    await require('./src/perps/alerts/alertsClient').onPerpsPushReceived(remoteMessage);
  } catch (e) {
    // ignore: the server keeps its last snapshot
  }
};
async function requestPermission() {
  const authStatus = await messaging().requestPermission();
  const enabled =
    authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
    authStatus === messaging.AuthorizationStatus.PROVISIONAL;
  if (enabled) {
    console.log("FCM Permission granted:", authStatus);
  } else {
    console.log("FCM Permission denied");
  }
}


messaging().onMessage(async (remoteMessage) => {
  perpsPushSnapshot(remoteMessage);
  await firebaseNotification(remoteMessage);
});

messaging().setBackgroundMessageHandler(async (remoteMessage) => {
  const perpsSync = perpsPushSnapshot(remoteMessage);
  const hasData = remoteMessage.data && Object.keys(remoteMessage.data).length > 0;
  const hasNotification = !!remoteMessage.notification;
  if (!hasNotification && !hasData) {
    console.log('FCM: Empty or Dismissal event ignored.');
    return;
  }
  if (!hasNotification) {
    await firebaseNotification(remoteMessage);
  }
  await perpsSync; // keep the headless task alive until the snapshot is sent
});

notifee.onBackgroundEvent(async ({ type, detail }) => {
  if (type === EventType.PRESS) {
    console.log('Notification:', detail.notification?.data);
    notePerpsAlertOpened(detail.notification); // Perps liquidation alert -> open Perps
    noteRwaOrderOpened(detail.notification); // RWA order settled -> open that order
    noteFundsOpened(detail.notification); // Perps deposit / withdrawal notice -> open Perps
  }
});
requestPermission();
let App = null;
const Root = (props) => {
  const [ready, setReady] = useState(App !== null);
  useEffect(() => {
    if (ready) return;
    loadAppEnvironment().then(() => {
      App = require('./App').default;
      setReady(true);
    });
  }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: '#011434' }} />;
  return <App {...props} />;
};
AppRegistry.registerComponent(Platform.OS==="ios"?"test_app":appName, () => Root);
