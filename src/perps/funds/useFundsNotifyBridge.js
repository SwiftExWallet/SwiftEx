// App-level part of Perps deposit / withdrawal notices, mounted once by the Home tab navigator:
//  - starts the single funds watcher for the main EVM wallet (only while Perps is available);
//  - opens the Perps tab when a notice was tapped, once the PIN lock is down (and asks the Perps
//    screen to open that sheet for failures / unknown status, so its status card is visible; a
//    credit / arrival is shown by the screen's own "Deposit credited" / "Withdrawal received").
import { useEffect, useRef } from "react";
import notifee, { EventType } from "@notifee/react-native";
import { isAppLocked, onAppLockChange } from "../../utils/appLock";
import { useMainEvmAddress } from "../hooks/usePerpsAgent";
import { fundsWatcher } from "./fundsService";
import { noteFundsOpened, peekPendingFundsOpen, takePendingFundsOpen, onFundsOpenRequest, requestFundsSheet } from "./fundsNotifyRoute";

// Opens a pending tap if the PIN lock is down and the Perps tab exists. -> true when it navigated.
export const openPendingFunds = (navigation, perpsVisible, locked = isAppLocked()) => {
  if (locked || !perpsVisible || !navigation || !peekPendingFundsOpen()) return false;
  const p = takePendingFundsOpen();
  if (!p) return false;
  navigation.navigate("HomeScreen", { screen: "Perps" });
  if (p.sheet) requestFundsSheet(p.kind);
  return true;
};

export const useFundsNotifyBridge = ({ navigation, perpsVisible }) => {
  const user = useMainEvmAddress();

  useEffect(() => {
    fundsWatcher.start();
    return undefined; // app-wide: keeps running while the app lives
  }, []);

  useEffect(() => {
    fundsWatcher.setUser(perpsVisible ? user : null);
  }, [user, perpsVisible]);

  // Taps on our notifications while the app is running / that launched it.
  useEffect(() => {
    notifee
      .getInitialNotification()
      .then((initial) => {
        if (initial && initial.notification) noteFundsOpened(initial.notification);
      })
      .catch(() => {});
    return notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS && detail && detail.notification) noteFundsOpened(detail.notification);
    });
  }, []);

  const navRef = useRef(navigation);
  navRef.current = navigation;
  const visibleRef = useRef(perpsVisible);
  visibleRef.current = perpsVisible;
  useEffect(() => {
    const open = () => openPendingFunds(navRef.current, visibleRef.current);
    open();
    const a = onFundsOpenRequest(open);
    const b = onAppLockChange((locked) => {
      if (!locked) open();
    });
    return () => {
      a();
      b();
    };
  }, []);
  useEffect(() => {
    if (perpsVisible) openPendingFunds(navRef.current, true);
  }, [perpsVisible]);
};
