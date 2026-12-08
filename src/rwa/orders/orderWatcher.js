// The ONE app-wide RWA order poller (pure factory; the app instance is wired in orderService.js).
//
// Polls only while: RWA is enabled, an EVM wallet is set, the app is in front, and the store has
// at least one open (not final) order for that wallet. No open orders -> no network calls at all.
// Same 6 s interval and the same checks the screens used to run (backend status + out-token balance
// fallback + "not sent after 2 min" -> failed). Ticks right away when the app comes back to the front.
// No background polling.
//
// When an order becomes final (whoever wrote it to the store), it is announced ONCE:
// `notifiedAt` is stored on the record, so it never repeats (also across restarts). Only orders this
// code has seen open are announced, so orders that were already final before this version (or before
// the app started) never produce a notice.
import { applyUpdate, isFinal, readStatusResponse } from "./orderState";
import { orderNoticeText } from "./orderNotice";

export const POLL_MS = 6000;
export const NOT_SENT_AFTER_MS = 2 * 60 * 1000;
export const NOT_SENT_ERROR = "The order was not sent. Nothing was traded.";

// deps: {
//   store: { load(wallet), upsert(wallet, record), subscribe(fn(wallet, list)) -> unsub },
//   fetchStatus(record) -> { res } | { error },  outBalance(chain, wallet, token) -> raw string,
//   receivedAmount(record, wallet) -> raw units string | null (exact, from the fill receipt),
//   notify({ record, title, body, toastOnly }),
//   appState: { isActive() -> bool, subscribe(fn(active)) -> unsub },
//   enabled() -> bool, now(), setInterval, clearInterval }
export const createOrderWatcher = (deps) => {
  const now = deps.now || (() => Date.now());
  const setI = deps.setInterval || setInterval;
  const clearI = deps.clearInterval || clearInterval;

  let wallet = null;
  let hasOpen = false;
  let active = false;
  let timer = null;
  let gen = 0; // bumps on every stop: an in-flight tick from an older run stops early
  let busy = false;
  let started = false;
  let unsubs = [];
  const seenOpen = new Set(); // record ids seen not final (this session)
  const claimed = new Set(); // record ids being / already announced (this session)
  const viewing = new Map(); // screen token -> { all } | { orderId }

  const shouldPoll = () => !!(deps.enabled() && wallet && active && hasOpen);

  const tick = async () => {
    if (busy || !shouldPoll()) return;
    busy = true;
    const myGen = gen;
    const w = wallet;
    try {
      const list = await deps.store.load(w);
      const open = list.filter((r) => !isFinal(r.stage));
      for (const r of open) {
        if (myGen !== gen || w !== wallet) break;
        const t = now();
        if (!r.orderHash) {
          // App closed / crashed before the order was sent: it can never fill.
          if (t - r.createdAt > NOT_SENT_AFTER_MS) {
            // eslint-disable-next-line no-await-in-loop
            await deps.store.upsert(w, { ...r, stage: "failed", error: NOT_SENT_ERROR, reason: "not-sent", doneAt: t });
          }
          continue;
        }
        let status = null;
        let fillTx = null;
        // eslint-disable-next-line no-await-in-loop
        const st = await Promise.resolve()
          .then(() => deps.fetchStatus(r))
          .catch(() => ({ error: true }));
        if (st && st.res) ({ status, fillTx } = readStatusResponse(st.res));
        let outBalance = null;
        try {
          // eslint-disable-next-line no-await-in-loop
          outBalance = await deps.outBalance(r.chain, w, r.outToken.address);
        } catch (e) {
          outBalance = null;
        }
        const next = applyUpdate(r, { status, fillTx, outBalance, now: now() });
        if (next.stage !== r.stage || next.fillTx !== r.fillTx || (status && status !== r.lastStatus)) {
          // eslint-disable-next-line no-await-in-loop
          await deps.store.upsert(w, { ...next, lastStatus: status || r.lastStatus || null });
        }
      }
    } catch (e) {
      // next tick retries
    } finally {
      busy = false;
    }
  };

  const refresh = () => {
    const want = shouldPoll();
    if (want && !timer) {
      timer = setI(tick, POLL_MS);
      tick();
    } else if (!want && timer) {
      clearI(timer);
      timer = null;
      gen += 1;
    }
  };

  const isViewing = (record) => {
    for (const v of viewing.values()) {
      if (v && (v.all || (v.orderId && v.orderId === record.id))) return true;
    }
    return false;
  };

  const announce = async (w, record) => {
    try {
      // Mark first (latest copy from the store), so a crash later can never cause a repeat.
      const list = await deps.store.load(w);
      const cur = list.find((x) => x.id === record.id) || record;
      if (cur.notifiedAt) return;
      await deps.store.upsert(w, { ...cur, notifiedAt: now() });
      let received = null;
      if (cur.stage === "filled" && cur.fillTx && deps.receivedAmount) {
        const units = await Promise.resolve()
          .then(() => deps.receivedAmount(cur, w))
          .catch(() => null);
        if (units) received = { units, exact: true };
      }
      const { title, body } = orderNoticeText(cur, received);
      await deps.notify({ record: cur, title, body, toastOnly: isViewing(cur) });
    } catch (e) {
      // a notice is best effort; the order card still shows the result
    }
  };

  const onList = (w, list) => {
    if (!w || w !== wallet || !Array.isArray(list)) return;
    list.forEach((r) => {
      if (!r || !r.id) return;
      if (!isFinal(r.stage)) {
        seenOpen.add(r.id);
        return;
      }
      if (r.notifiedAt || claimed.has(r.id) || !seenOpen.has(r.id)) return;
      // Orders that failed before being sent (signing cancelled, safety check…) are shown by the
      // trade screen the user is on; only sent orders and the "not sent after 2 min" case are announced.
      if (!r.orderHash && r.reason !== "not-sent") return;
      claimed.add(r.id);
      announce(w, r);
    });
    hasOpen = list.some((r) => r && !isFinal(r.stage));
    refresh();
  };

  return {
    // Idempotent. Subscribes to the store and the app state once.
    start() {
      if (started) return;
      started = true;
      active = deps.appState.isActive();
      unsubs = [
        deps.store.subscribe((w, list) => onList(w, list)),
        deps.appState.subscribe((a) => {
          active = !!a;
          refresh();
        }),
      ];
      refresh();
    },
    stop() {
      unsubs.forEach((u) => u && u());
      unsubs = [];
      started = false;
      if (timer) clearI(timer);
      timer = null;
      gen += 1;
    },
    async setWallet(w) {
      const next = w || null;
      if (next === wallet) return;
      wallet = next;
      hasOpen = false;
      seenOpen.clear();
      refresh();
      if (!wallet) return;
      const list = await deps.store.load(wallet).catch(() => []);
      onList(next, list);
    },
    // A screen showing orders asks for a fresh check now (no second poller).
    tickNow() {
      if (shouldPoll()) tick();
    },
    // token: one per screen. v: { all: true } (RWA home: every open order card) | { orderId } | null.
    setViewing(token, v) {
      if (v) viewing.set(token, v);
      else viewing.delete(token);
    },
    isPolling: () => !!timer,
    __state: () => ({ wallet, hasOpen, active, polling: !!timer, seenOpen: Array.from(seenOpen) }),
  };
};
