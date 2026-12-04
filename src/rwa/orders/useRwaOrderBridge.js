// App-level part of RWA order notices, mounted once by the Home tab navigator (after the PIN unlock):
//  - starts the single order watcher for the current EVM wallet (polls only while orders are open);
//  - opens the order (trade screen with its details) when a notice was tapped, once the PIN lock is down.
import { useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import notifee, { EventType } from "@notifee/react-native";
import { RWA_ENABLED } from "../config";
import { isAppLocked, onAppLockChange } from "../../utils/appLock";
import { orderWatcher } from "./orderService";
import { noteRwaOrderOpened, takePendingRwaOpen, peekPendingRwaOpen, onRwaOpenRequest } from "./orderNotifyRoute";

// Opens a pending tap if the PIN lock is down (pure enough to unit test with a fake navigation).
export const openPendingRwaOrder = (navigation, locked = isAppLocked()) => {
  if (locked || !navigation || !peekPendingRwaOpen()) return false;
  const p = takePendingRwaOpen();
  if (!p) return false;
  if (p.groupKey) {
    const go = navigation.push || navigation.navigate;
    go.call(navigation, "RwaTrade", { key: p.groupKey, side: p.side, orderId: p.orderId });
  } else {
    navigation.navigate("RwaHome");
  }
  return true;
};

export const useRwaOrderBridge = ({ navigation }) => {
  const wallet = useSelector((s) => s?.wallet?.address) || null;

  useEffect(() => {
    if (!RWA_ENABLED) return undefined;
    orderWatcher.start();
    return undefined; // app-wide: keeps running while the app lives
  }, []);

  useEffect(() => {
    if (!RWA_ENABLED) return;
    orderWatcher.setWallet(wallet);
  }, [wallet]);

  // Taps on our notifications while the app is running / that launched it.
  useEffect(() => {
    if (!RWA_ENABLED) return undefined;
    notifee
      .getInitialNotification()
      .then((initial) => {
        if (initial && initial.notification) noteRwaOrderOpened(initial.notification);
      })
      .catch(() => {});
    return notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS && detail && detail.notification) noteRwaOrderOpened(detail.notification);
    });
  }, []);

  const navRef = useRef(navigation);
  navRef.current = navigation;
  useEffect(() => {
    if (!RWA_ENABLED) return undefined;
    const open = () => openPendingRwaOrder(navRef.current);
    open(); // a tap recorded before the tabs were ready (cold start)
    const a = onRwaOpenRequest(open);
    const b = onAppLockChange((locked) => {
      if (!locked) open();
    });
    return () => {
      a();
      b();
    };
  }, []);
};
