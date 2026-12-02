// App-level part of Perps liquidation alerts, mounted once by the Home tab navigator (after the
// PIN unlock):
//  - upload a fresh snapshot when the app starts and every time it comes back to the front
//    (reason "foreground"; bursts merged, max 5/min; skipped when the wallet has no trading key);
//  - open the Perps tab when a liquidation alert was tapped: level 1/2 -> that position with the
//    Add margin sheet, level 3 / liquidated -> positions + History; then a "push" snapshot so the
//    server gets the truth.
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import notifee, { EventType } from "@notifee/react-native";
import { PERPS_ALERTS_ENABLED } from "../config";
import { useMainEvmAddress } from "../hooks/usePerpsAgent";
import { requestFocus } from "../utils/positionFocus";
import { syncPerpsAlerts } from "./alertsClient";
import {
  notePerpsAlertOpened,
  takePendingPerpsOpen,
  onPerpsOpenRequest,
  requestPerpsScreenAction,
} from "./notificationRoute";

export const usePerpsAlertsBridge = ({ navigation, perpsVisible }) => {
  const user = useMainEvmAddress();

  useEffect(() => {
    if (!PERPS_ALERTS_ENABLED || !user) return undefined;
    // Forced: the server needs a recent snapshotAt even when nothing changed.
    syncPerpsAlerts({ reason: "foreground", force: true, user });
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") syncPerpsAlerts({ reason: "foreground", force: true, user });
    });
    return () => sub.remove();
  }, [user]);

  // Taps on alerts shown by notifee (foreground messages / data-only messages). Only acts on
  // liquidation alerts; other notifications keep their current behaviour.
  useEffect(() => {
    if (!PERPS_ALERTS_ENABLED) return undefined;
    notifee
      .getInitialNotification()
      .then((initial) => {
        if (initial && initial.notification) notePerpsAlertOpened(initial.notification);
      })
      .catch(() => {});
    return notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS && detail && detail.notification) notePerpsAlertOpened(detail.notification);
    });
  }, []);

  const visibleRef = useRef(perpsVisible);
  visibleRef.current = perpsVisible;
  const userRef = useRef(user);
  userRef.current = user;
  useEffect(() => {
    if (!PERPS_ALERTS_ENABLED || !perpsVisible) return undefined;
    const open = () => {
      if (!visibleRef.current) return;
      const p = takePendingPerpsOpen();
      if (!p) return;
      navigation.navigate("HomeScreen", { screen: "Perps" });
      // Same highlight as the order sheet's "View position" (expires if the row never appears).
      if (p.symbol && p.action !== "review") requestFocus({ kind: "position", symbol: p.symbol, strength: "strong" });
      requestPerpsScreenAction(p); // Add margin sheet / History, run by the Perps screen
      if (userRef.current) syncPerpsAlerts({ reason: "push", force: true, user: userRef.current });
    };
    open(); // a tap recorded before the tabs were ready (cold start)
    return onPerpsOpenRequest(open);
  }, [perpsVisible, navigation]);
};
