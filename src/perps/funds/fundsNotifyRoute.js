// Taps on Perps deposit / withdrawal notices (tray or the toast's "View"). Handlers only RECORD the
// tap; the app-level bridge (useFundsNotifyBridge) opens the Perps tab once the PIN lock is down,
// and the Perps screen opens that sheet (its status card) when one was asked for.
// No app imports, so index.js can use it safely.
//
// Notification data: { type: 'perps_funds', kind: 'deposit'|'withdraw', sheet: '1'|'' }
export const PERPS_FUNDS_TYPE = "perps_funds";

const PENDING_TTL_MS = 10 * 60 * 1000; // includes time on the PIN screen

export const isFundsNotice = (data) => !!data && data.type === PERPS_FUNDS_TYPE;

export const fundsRoute = (data) => {
  if (!isFundsNotice(data)) return null;
  const kind = data.kind === "withdraw" ? "withdraw" : "deposit";
  return { kind, sheet: data.sheet === "1" || data.sheet === true };
};

let pending = null;
const listeners = new Set();

// notification: a notifee notification ({ data }) or a bare data object. True when it was ours.
export const noteFundsOpened = (notification) => {
  const data = notification && notification.data ? notification.data : notification;
  const route = fundsRoute(data);
  if (!route) return false;
  pending = { ...route, at: Date.now() };
  listeners.forEach((fn) => fn(pending));
  return true;
};

export const peekPendingFundsOpen = () => (pending && Date.now() - pending.at <= PENDING_TTL_MS ? pending : null);
export const takePendingFundsOpen = () => {
  const p = peekPendingFundsOpen();
  pending = null;
  return p;
};
export const onFundsOpenRequest = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// ---- bridge -> Perps screen: open the deposit / withdraw sheet (status card) ----
let sheetRequest = null; // { kind, at }
const sheetListeners = new Set();
export const requestFundsSheet = (kind) => {
  sheetRequest = { kind, at: Date.now() };
  sheetListeners.forEach((fn) => fn(sheetRequest));
};
export const takeFundsSheetRequest = () => {
  const r = sheetRequest && Date.now() - sheetRequest.at <= PENDING_TTL_MS ? sheetRequest : null;
  sheetRequest = null;
  return r;
};
export const onFundsSheetRequest = (fn) => {
  sheetListeners.add(fn);
  return () => sheetListeners.delete(fn);
};
