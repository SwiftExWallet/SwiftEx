// The app's single RWA order watcher (see orderWatcher.js), wired to the real store, backend, RPCs,
// toast (react-native-snackbar, as reusables/Toasts) and a local notification (notifee, Android
// channel "rwa_orders"). Started once by useRwaOrderBridge (Home tab navigator).
import { AppState, Platform } from "react-native";
import notifee, { AndroidImportance } from "@notifee/react-native";
import Snackbar from "react-native-snackbar";
import { RWA_ENABLED } from "../config";
import { isAppLocked } from "../../utils/appLock";
import { loadOrders, upsertOrder, subscribeOrders } from "./orderStore";
import { fetchOrderStatus } from "./executeOrder";
import { tokenBalance, withRpc } from "../api/balances";
import { createOrderWatcher } from "./orderWatcher";
import { receivedFromReceipt } from "./orderNotice";
import { RWA_ORDER_TYPE, noteRwaOrderOpened } from "./orderNotifyRoute";

export const RWA_ORDERS_CHANNEL = "rwa_orders";

let channelReady = null;
export const ensureRwaOrdersChannel = () => {
  if (Platform.OS !== "android") return Promise.resolve(null);
  if (!channelReady) {
    channelReady = notifee
      .createChannel({ id: RWA_ORDERS_CHANNEL, name: "Stock orders", importance: AndroidImportance.DEFAULT })
      .catch(() => {
        channelReady = null;
        return null;
      });
  }
  return channelReady;
};

// Exact amount received: out-token Transfer logs to the wallet in the fill transaction.
const receivedAmount = (record, wallet) =>
  withRpc(record.chain, async (provider) => {
    const receipt = await provider.getTransactionReceipt(record.fillTx);
    if (!receipt) throw new Error("no receipt yet");
    return receivedFromReceipt(receipt, record.outToken.address, wallet);
  });

const TOAST_COLORS = { filled: "#4CA6EA", failed: "red" }; // same colours as reusables/Toasts

const notify = async ({ record, title, body, toastOnly }) => {
  const data = { type: RWA_ORDER_TYPE, orderId: String(record.id), groupKey: record.groupKey || "", side: record.side === "sell" ? "sell" : "buy" };
  // Toast (not over the PIN screen: the tray notification is enough then).
  if (!isAppLocked()) {
    try {
      Snackbar.show({
        text: `${title}. ${body}`,
        duration: Snackbar.LENGTH_LONG,
        numberOfLines: 3,
        ...(TOAST_COLORS[record.stage] ? { backgroundColor: TOAST_COLORS[record.stage] } : {}),
        action: { text: "View", textColor: "#FFFFFF", onPress: () => noteRwaOrderOpened({ data }) },
      });
    } catch (e) {
      // ignore
    }
  }
  if (toastOnly) return;
  try {
    const channelId = await ensureRwaOrdersChannel();
    await notifee.displayNotification({
      id: `rwa-${record.id}`,
      title,
      body,
      data,
      android: { channelId: channelId || RWA_ORDERS_CHANNEL, pressAction: { id: "default" } },
      ios: { foregroundPresentationOptions: { alert: true, badge: false, sound: false } },
    });
  } catch (e) {
    // ignore: the toast / order card still shows it
  }
};

export const orderWatcher = createOrderWatcher({
  store: { load: loadOrders, upsert: upsertOrder, subscribe: subscribeOrders },
  fetchStatus: fetchOrderStatus,
  outBalance: tokenBalance,
  receivedAmount,
  notify,
  appState: {
    isActive: () => AppState.currentState === "active",
    subscribe: (fn) => {
      const sub = AppState.addEventListener("change", (s) => fn(s === "active"));
      return () => sub.remove();
    },
  },
  enabled: () => RWA_ENABLED,
});
