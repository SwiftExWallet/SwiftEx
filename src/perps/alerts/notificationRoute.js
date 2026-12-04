// Liquidation-alert taps. The FCM / notifee handlers only RECORD the tap here; the Home tab
// navigator (usePerpsAlertsBridge, mounted after the PIN unlock) opens Perps when it can, and the
// Perps screen then runs the action (Add margin sheet / History).
// No app imports, so index.js and the FCM handlers can use it safely.
//
// Push data from the alerts server:
//   { type:'perps_liquidation', screen:'perps', symbol, side:'LONG'|'SHORT'|'', kind:'cross'|'isolated',
//     level:'1'|'2'|'3', state:'warn'|'danger'|'liquidated', liqPrice }
export const PERPS_ALERT_TYPE = "perps_liquidation";

const PENDING_TTL_MS = 10 * 60 * 1000;
const ACTION_TTL_MS = 5 * 60 * 1000; // includes time spent on the PIN screen

export const isPerpsAlert = (data) => !!data && data.type === PERPS_ALERT_TYPE;

// Where a tapped alert leads (pure):
//   level 1 / 2              -> 'addMargin': that position with the Add margin sheet open
//   level 3 or 'liquidated'  -> 'review': positions + trade history, to see what happened
//   anything else (older payloads without a level) -> 'open': Perps, highlighting the symbol
// -> { action, symbol, side, kind, level, state } | null
export const perpsAlertRoute = (data) => {
  if (!isPerpsAlert(data)) return null;
  const symbol = typeof data.symbol === "string" && data.symbol ? data.symbol : null;
  const side = data.side === "LONG" || data.side === "SHORT" ? data.side : null;
  const kind = data.kind === "isolated" ? "isolated" : data.kind === "cross" ? "cross" : null;
  const level = [1, 2, 3].includes(Number(data.level)) ? Number(data.level) : null;
  const state = typeof data.state === "string" ? data.state : null;
  let action = "open";
  if (state === "liquidated" || level === 3) action = "review";
  else if (level === 1 || level === 2) action = "addMargin";
  return { action, symbol, side, kind, level, state };
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const isIsolated = (p) => String((p && p.marginType) || "").toLowerCase().startsWith("iso");
const sideOf = (p) => {
  const ps = String((p && p.positionSide) || "").toUpperCase();
  if (ps === "LONG" || ps === "SHORT") return ps;
  return num(p && p.positionAmt) > 0 ? "LONG" : "SHORT";
};

// The open position an alert is about (pure). Isolated: symbol + side. Cross: that symbol if given,
// else the largest cross position (the alert is about the whole cross account). -> row | null
export const findAlertPosition = (route, positions) => {
  if (!route || !Array.isArray(positions) || !positions.length) return null;
  const open = positions.filter((p) => p && p.symbol && num(p.positionAmt) !== 0);
  const kindOk = (p) => (route.kind === "isolated" ? isIsolated(p) : route.kind === "cross" ? !isIsolated(p) : true);
  const sameSymbol = open.filter((p) => kindOk(p) && (!route.symbol || p.symbol === route.symbol));
  const exact = sameSymbol.filter((p) => !route.side || sideOf(p) === route.side);
  const pool = exact.length ? exact : route.kind === "isolated" ? [] : sameSymbol;
  if (!pool.length) return null;
  const notional = (p) => Math.abs(num(p.positionAmt)) * num(p.markPrice);
  return pool.reduce((a, b) => (notional(b) > notional(a) ? b : a));
};

// ---- tap recorded by the push handlers -> opened by the bridge ----
let pending = null; // { ...route, at }
const listeners = new Set();

// Returns true when the message was a liquidation alert (and is now pending).
export const notePerpsAlertOpened = (remoteMessage) => {
  const route = perpsAlertRoute(remoteMessage && remoteMessage.data);
  if (!route) return false;
  pending = { ...route, at: Date.now() };
  listeners.forEach((fn) => fn(pending));
  return true;
};

export const takePendingPerpsOpen = () => {
  const p = pending && Date.now() - pending.at <= PENDING_TTL_MS ? pending : null;
  pending = null;
  return p;
};

export const onPerpsOpenRequest = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// ---- bridge -> Perps screen (Add margin sheet / History) ----
let screenAction = null; // { ...route, at }
const actionListeners = new Set();

export const requestPerpsScreenAction = (route) => {
  if (!route || route.action === "open") return;
  screenAction = { ...route, at: Date.now() };
  actionListeners.forEach((fn) => fn(screenAction));
};

export const getPerpsScreenAction = () =>
  screenAction && Date.now() - screenAction.at <= ACTION_TTL_MS ? screenAction : null;

export const consumePerpsScreenAction = (a) => {
  if (screenAction && (!a || a.at === screenAction.at)) screenAction = null;
  actionListeners.forEach((fn) => fn(null));
};

export const onPerpsScreenAction = (fn) => {
  actionListeners.add(fn);
  return () => actionListeners.delete(fn);
};
