// The app's single RWA order watcher (see orderWatcher.js), wired to the real store, backend, RPCs,
// and the shared in-app notice (utils/localNotice: toast + local notification on the Android
// channel "rwa_orders"). Started once by useRwaOrderBridge (Home tab navigator).
import { AppState } from "react-native";
import { RWA_ENABLED } from "../config";
import { showLocalNotice } from "../../utils/localNotice";
import { loadOrders, upsertOrder, subscribeOrders } from "./orderStore";
import { fetchOrderStatus } from "./executeOrder";
import { tokenBalance, withRpc } from "../api/balances";
import { createOrderWatcher } from "./orderWatcher";
import { receivedFromReceipt } from "./orderNotice";
import { RWA_ORDER_TYPE, noteRwaOrderOpened } from "./orderNotifyRoute";

export const RWA_ORDERS_CHANNEL = "rwa_orders";
const CHANNEL = { id: RWA_ORDERS_CHANNEL, name: "Stock orders" };

// Exact amount received: out-token Transfer logs to the wallet in the fill transaction.
const receivedAmount = (record, wallet) =>
  withRpc(record.chain, async (provider) => {
    const receipt = await provider.getTransactionReceipt(record.fillTx);
    if (!receipt) throw new Error("no receipt yet");
    return receivedFromReceipt(receipt, record.outToken.address, wallet);
  });

const notify = ({ record, title, body, toastOnly }) => {
  const data = { type: RWA_ORDER_TYPE, orderId: String(record.id), groupKey: record.groupKey || "", side: record.side === "sell" ? "sell" : "buy" };
  return showLocalNotice({
    channel: CHANNEL,
    id: `rwa-${record.id}`,
    title,
    body,
    data,
    tone: record.stage === "filled" ? "success" : record.stage === "failed" ? "error" : null,
    toastOnly,
    onView: () => noteRwaOrderOpened({ data }),
  });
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
