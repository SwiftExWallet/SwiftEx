// Taps on "order settled" notices (tray notification or the toast's "View"). The handlers only
// RECORD the tap here; the app-level bridge (useRwaOrderBridge, mounted by the Home tab navigator)
// opens the order once the PIN lock is down. No app imports, so index.js can use it safely.
//
// Notification data: { type: 'rwa_order', orderId, groupKey, side: 'buy'|'sell' }
export const RWA_ORDER_TYPE = "rwa_order";

const PENDING_TTL_MS = 10 * 60 * 1000; // includes time spent on the PIN screen

export const isRwaOrderNotice = (data) => !!data && data.type === RWA_ORDER_TYPE;

// Where a tap leads (pure): the trade screen with that order's details, or RWA home.
export const rwaOrderRoute = (data) => {
  if (!isRwaOrderNotice(data)) return null;
  const orderId = typeof data.orderId === "string" && data.orderId ? data.orderId : null;
  const groupKey = typeof data.groupKey === "string" && data.groupKey ? data.groupKey : null;
  const side = data.side === "sell" ? "sell" : "buy";
  return { orderId, groupKey, side };
};

let pending = null; // { ...route, at }
const listeners = new Set();

// notification: a notifee notification ({ data }) or a bare data object. True when it was ours.
export const noteRwaOrderOpened = (notification) => {
  const data = notification && notification.data ? notification.data : notification;
  const route = rwaOrderRoute(data);
  if (!route) return false;
  pending = { ...route, at: Date.now() };
  listeners.forEach((fn) => fn(pending));
  return true;
};

export const takePendingRwaOpen = () => {
  const p = pending && Date.now() - pending.at <= PENDING_TTL_MS ? pending : null;
  pending = null;
  return p;
};

export const peekPendingRwaOpen = () => (pending && Date.now() - pending.at <= PENDING_TTL_MS ? pending : null);

export const onRwaOpenRequest = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
