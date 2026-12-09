// The app's single Perps deposit / withdrawal watcher (fundsWatcher.js) wired to the real trackers,
// the stored trading key and the shared in-app notice (toast + local notification on the Android
// channel "perps_funds"). Started once by useFundsNotifyBridge (Home tab navigator).
import { AppState } from "react-native";
import { PERPS_ENABLED } from "../config";
import { showLocalNotice } from "../../utils/localNotice";
import { getUsableAgent } from "../hooks/usePerpsAgent";
import {
  getDepositRecord,
  subscribeDeposit,
  loadDeposit,
  markDepositNotified,
  isDepositActive,
  isDepositSending,
  mayBeCredited,
  watchCredit,
  UNKNOWN_STATUS_TEXT,
} from "../storage/depositTracker";
import {
  getWithdrawRecord,
  subscribeWithdraw,
  loadWithdraw,
  markWithdrawNotified,
  isWithdrawActive,
  isWithdrawSending,
  watchWithdraw,
} from "../storage/withdrawTracker";
import { createFundsWatcher } from "./fundsWatcher";
import { fundsNoticeText } from "./fundsNotice";
import { PERPS_FUNDS_TYPE, noteFundsOpened } from "./fundsNotifyRoute";

export const PERPS_FUNDS_CHANNEL = "perps_funds";
const CHANNEL = { id: PERPS_FUNDS_CHANNEL, name: "Perps deposits & withdrawals" };

const notify = ({ kind, event, record, title, body, toastOnly, sheet }) => {
  const data = { type: PERPS_FUNDS_TYPE, kind, sheet: sheet ? "1" : "" };
  return showLocalNotice({
    channel: CHANNEL,
    id: `perps-${kind}-${record.startedAt}`,
    title,
    body,
    data,
    tone: event === "credited" || event === "arrived" ? "success" : event === "failed" ? "error" : null,
    toastOnly,
    onView: () => noteFundsOpened({ data }),
  });
};

export const fundsWatcher = createFundsWatcher({
  deposit: {
    get: getDepositRecord,
    subscribe: subscribeDeposit,
    load: loadDeposit,
    isActive: isDepositActive,
    mayBeCredited,
    watch: watchCredit,
    markNotified: markDepositNotified,
    isSending: isDepositSending,
  },
  withdraw: {
    get: getWithdrawRecord,
    subscribe: subscribeWithdraw,
    load: loadWithdraw,
    isActive: isWithdrawActive,
    watch: watchWithdraw,
    markNotified: markWithdrawNotified,
    isSending: isWithdrawSending,
  },
  getAgent: getUsableAgent,
  texts: (kind, event, record) => fundsNoticeText(kind, event, record, UNKNOWN_STATUS_TEXT),
  notify,
  appState: {
    isActive: () => AppState.currentState === "active",
    subscribe: (fn) => {
      const sub = AppState.addEventListener("change", (s) => fn(s === "active"));
      return () => sub.remove();
    },
  },
  enabled: () => PERPS_ENABLED,
});
