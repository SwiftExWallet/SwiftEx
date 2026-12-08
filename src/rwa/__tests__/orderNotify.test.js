// RWA order notices: the single app-wide watcher, notify-once, received amounts, texts, tap routing.
import { ethers } from "ethers";
import { createOrderWatcher, POLL_MS, NOT_SENT_ERROR } from "../orders/orderWatcher";
import { receivedFromReceipt, fmtReceived, orderNoticeText, TRANSFER_TOPIC } from "../orders/orderNotice";

const WALLET = "0x1111111111111111111111111111111111111111";
const BSC_USDC = { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18 };
const AAPL = { symbol: "AAPLon", address: "0x2222222222222222222222222222222222222222", decimals: 18 };

const flush = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve(); // eslint-disable-line no-await-in-loop
};

// In-memory store with the same shape as orderStore (listeners called on every save).
const makeStore = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  const listeners = new Set();
  return {
    data,
    load: jest.fn(async (w) => data.get(w) || []),
    upsert: jest.fn(async (w, rec) => {
      const list = [rec, ...(data.get(w) || []).filter((r) => r.id !== rec.id)];
      data.set(w, list);
      listeners.forEach((fn) => fn(w, list));
      return list;
    }),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
};

const makeApp = (active = true) => {
  const fns = new Set();
  const app = {
    active,
    isActive: () => app.active,
    subscribe: (fn) => {
      fns.add(fn);
      return () => fns.delete(fn);
    },
    set(a) {
      app.active = a;
      fns.forEach((fn) => fn(a));
    },
  };
  return app;
};

const sell = (over = {}) => ({
  id: "0xhash1",
  orderHash: "0xhash1",
  groupKey: "ondo:AAPL",
  assetId: "bsc-aaplon",
  symbol: "AAPLon",
  side: "sell",
  chain: "BSC",
  inToken: { address: AAPL.address, decimals: 18, symbol: "AAPLon" },
  outToken: { address: BSC_USDC.address, decimals: 18, symbol: "USDC" },
  amountIn: "0.0055",
  expectedOut: "1870000000000000000",
  minOut: "1850000000000000000",
  outBalanceBefore: "0",
  stage: "submitted",
  createdAt: Date.now(),
  expiresAt: Date.now() + 8 * 60 * 1000,
  fillTx: null,
  error: null,
  ...over,
});

const setup = ({ orders = [], active = true, status = "pending", fillTx = null, received = "1875000000000000000" } = {}) => {
  const store = makeStore(orders.length ? { [WALLET]: orders } : {});
  const app = makeApp(active);
  const st = { status, fillTx };
  const deps = {
    store,
    fetchStatus: jest.fn(async () => ({ res: { data: { status: st.status, fills: st.fillTx ? [{ txHash: st.fillTx }] : [] } } })),
    outBalance: jest.fn(async () => "0"),
    receivedAmount: jest.fn(async () => received),
    notify: jest.fn(async () => {}),
    appState: app,
    enabled: () => true,
  };
  const w = createOrderWatcher(deps);
  return { w, deps, store, app, st };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("app-wide order watcher", () => {
  test("no open orders -> zero network calls", async () => {
    const { w, deps } = setup({ orders: [sell({ stage: "filled", notifiedAt: 1 })] });
    w.start();
    await w.setWallet(WALLET);
    jest.advanceTimersByTime(POLL_MS * 5);
    await flush();
    expect(w.isPolling()).toBe(false);
    expect(deps.fetchStatus).not.toHaveBeenCalled();
    expect(deps.outBalance).not.toHaveBeenCalled();
  });

  test("no wallet -> nothing", async () => {
    const { w, deps } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(null);
    jest.advanceTimersByTime(POLL_MS * 3);
    await flush();
    expect(deps.fetchStatus).not.toHaveBeenCalled();
  });

  test("open order -> polls right away and every 6 s", async () => {
    const { w, deps } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(WALLET);
    await flush();
    expect(w.isPolling()).toBe(true);
    expect(deps.fetchStatus).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(POLL_MS);
    await flush();
    expect(deps.fetchStatus).toHaveBeenCalledTimes(2);
  });

  test("becomes filled -> exactly one notification, notifiedAt stored, polling stops", async () => {
    const { w, deps, store, st } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(WALLET);
    await flush();
    expect(deps.notify).not.toHaveBeenCalled();
    st.status = "filled";
    st.fillTx = "0xfill";
    jest.advanceTimersByTime(POLL_MS);
    await flush();
    expect(deps.notify).toHaveBeenCalledTimes(1);
    const n = deps.notify.mock.calls[0][0];
    expect(n.title).toBe("Sold AAPLon");
    expect(n.body).toBe("Received 1.87 USDC.");
    expect(n.toastOnly).toBe(false);
    expect(deps.receivedAmount).toHaveBeenCalledTimes(1);
    const rec = store.data.get(WALLET)[0];
    expect(rec.stage).toBe("filled");
    expect(typeof rec.notifiedAt).toBe("number");
    expect(w.isPolling()).toBe(false);
    // later saves of the same record (e.g. a screen) never repeat it
    await store.upsert(WALLET, { ...rec, checkedAt: 5 });
    jest.advanceTimersByTime(POLL_MS * 3);
    await flush();
    expect(deps.notify).toHaveBeenCalledTimes(1);
  });

  test("restart with notifiedAt -> no repeat", async () => {
    const first = setup({ orders: [sell()], status: "filled", fillTx: "0xfill" });
    first.w.start();
    await first.w.setWallet(WALLET);
    await flush();
    expect(first.deps.notify).toHaveBeenCalledTimes(1);
    first.w.stop();
    // "restart": same persisted records, new watcher
    const again = setup({ orders: first.store.data.get(WALLET) });
    again.w.start();
    await again.w.setWallet(WALLET);
    jest.advanceTimersByTime(POLL_MS * 3);
    await flush();
    expect(again.deps.notify).not.toHaveBeenCalled();
    expect(again.deps.fetchStatus).not.toHaveBeenCalled();
  });

  test("orders already final before this version (no notifiedAt) -> never notified", async () => {
    const { w, deps, store } = setup({ orders: [sell({ stage: "filled" }), sell({ id: "0xh2", orderHash: "0xh2", stage: "expired" })] });
    w.start();
    await w.setWallet(WALLET);
    await store.upsert(WALLET, { ...store.data.get(WALLET)[0], checkedAt: 1 }); // any later save
    await flush();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  test("a final order written by someone else (e.g. a screen) is announced once too", async () => {
    const { w, deps, store } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(WALLET);
    await flush();
    await store.upsert(WALLET, { ...store.data.get(WALLET)[0], stage: "expired", doneAt: Date.now() });
    await store.upsert(WALLET, { ...store.data.get(WALLET)[0], checkedAt: 2 });
    await flush();
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.notify.mock.calls[0][0].title).toBe("AAPLon order expired");
  });

  test("failures before sending (no order hash) are not announced; 'not sent after 2 min' is", async () => {
    const { w, deps, store } = setup({ orders: [] });
    w.start();
    await w.setWallet(WALLET);
    const local = sell({ id: "local-1", orderHash: null, stage: "signing" });
    await store.upsert(WALLET, local);
    await store.upsert(WALLET, { ...local, stage: "failed", error: "Signing was cancelled. Nothing was sent." });
    await flush();
    expect(deps.notify).not.toHaveBeenCalled();
    const stale = sell({ id: "local-2", orderHash: null, stage: "submitting", createdAt: Date.now() - 3 * 60 * 1000 });
    await store.upsert(WALLET, stale);
    await flush();
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.notify.mock.calls[0][0]).toMatchObject({ title: "AAPLon order failed", body: NOT_SENT_ERROR });
  });

  test("app in background -> no polling; back in front -> immediate tick", async () => {
    const { w, deps, app } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(WALLET);
    await flush();
    expect(deps.fetchStatus).toHaveBeenCalledTimes(1);
    app.set(false);
    expect(w.isPolling()).toBe(false);
    jest.advanceTimersByTime(POLL_MS * 5);
    await flush();
    expect(deps.fetchStatus).toHaveBeenCalledTimes(1);
    app.set(true);
    await flush();
    expect(deps.fetchStatus).toHaveBeenCalledTimes(2); // right away, not after 6 s
  });

  test("starts in background -> nothing until the app is in front", async () => {
    const { w, deps, app } = setup({ orders: [sell()], active: false });
    w.start();
    await w.setWallet(WALLET);
    jest.advanceTimersByTime(POLL_MS * 3);
    await flush();
    expect(deps.fetchStatus).not.toHaveBeenCalled();
    app.set(true);
    await flush();
    expect(deps.fetchStatus).toHaveBeenCalledTimes(1);
  });

  test("order card on screen -> toast only", async () => {
    const { w, deps, st } = setup({ orders: [sell()] });
    w.start();
    await w.setWallet(WALLET);
    w.setViewing("rwa-trade", { orderId: "0xhash1" });
    await flush();
    st.status = "filled";
    jest.advanceTimersByTime(POLL_MS);
    await flush();
    expect(deps.notify.mock.calls[0][0].toastOnly).toBe(true);
  });

  test("other order on screen -> toast + tray; RWA home -> toast only", async () => {
    const a = setup({ orders: [sell()], status: "expired" });
    a.w.setViewing("t", { orderId: "other" });
    a.w.start();
    await a.w.setWallet(WALLET);
    await flush();
    expect(a.deps.notify.mock.calls[0][0].toastOnly).toBe(false);
    const b = setup({ orders: [sell()], status: "expired" });
    b.w.setViewing("home", { all: true });
    b.w.start();
    await b.w.setWallet(WALLET);
    await flush();
    expect(b.deps.notify.mock.calls[0][0].toastOnly).toBe(true);
  });

  test("filled without a fill tx (balance check) -> 'about' the quoted amount, no receipt read", async () => {
    const { w, deps } = setup({ orders: [sell()] });
    deps.outBalance.mockResolvedValue("1900000000000000000");
    w.start();
    await w.setWallet(WALLET);
    await flush();
    expect(deps.receivedAmount).not.toHaveBeenCalled();
    expect(deps.notify.mock.calls[0][0].body).toBe("Received about 1.87 USDC.");
  });

  test("receipt read fails -> 'about'", async () => {
    const { w, deps } = setup({ orders: [sell()], status: "filled", fillTx: "0xfill" });
    deps.receivedAmount.mockRejectedValue(new Error("rpc down"));
    w.start();
    await w.setWallet(WALLET);
    await flush();
    expect(deps.notify.mock.calls[0][0].body).toBe("Received about 1.87 USDC.");
  });
});

describe("received amount from the fill receipt", () => {
  const topicAddr = (a) => ethers.utils.hexZeroPad(a.toLowerCase(), 32);
  const log = (token, to, units, from = "0x3333333333333333333333333333333333333333") => ({
    address: token,
    topics: [TRANSFER_TOPIC, topicAddr(from), topicAddr(to)],
    data: ethers.utils.hexZeroPad(ethers.BigNumber.from(units).toHexString(), 32),
  });

  test("sell to USDC (18 decimals on BSC): sums Transfer logs of USDC to the wallet only", () => {
    const receipt = {
      logs: [
        log(BSC_USDC.address, WALLET, "1800000000000000000"),
        log(BSC_USDC.address, WALLET, "75000000000000000"),
        log(BSC_USDC.address, "0x4444444444444444444444444444444444444444", "9000000000000000000"), // fee / resolver
        log(AAPL.address, "0x5555555555555555555555555555555555555555", "5500000000000000"), // sold token out
        { address: BSC_USDC.address, topics: ["0xdeadbeef"], data: "0x01" }, // other event
      ],
    };
    const units = receivedFromReceipt(receipt, BSC_USDC.address.toLowerCase(), WALLET.toUpperCase().replace("0X", "0x"));
    expect(units).toBe("1875000000000000000");
    expect(fmtReceived(units, BSC_USDC)).toBe("1.87");
  });

  test("buy AAPLon", () => {
    const receipt = { logs: [log(BSC_USDC.address, "0x4444444444444444444444444444444444444444", "1870000000000000000"), log(AAPL.address, WALLET, "5512345678901234")] };
    const units = receivedFromReceipt(receipt, AAPL.address, WALLET);
    expect(units).toBe("5512345678901234");
    expect(fmtReceived(units, AAPL)).toBe("0.0055");
  });

  test("no matching log / no receipt -> null", () => {
    expect(receivedFromReceipt({ logs: [] }, AAPL.address, WALLET)).toBeNull();
    expect(receivedFromReceipt(null, AAPL.address, WALLET)).toBeNull();
  });
});

describe("notice texts", () => {
  test("filled sell / buy (exact)", () => {
    expect(orderNoticeText(sell({ stage: "filled" }), { units: "1870000000000000000", exact: true })).toEqual({ title: "Sold AAPLon", body: "Received 1.87 USDC." });
    const buy = sell({ side: "buy", stage: "filled", outToken: { address: AAPL.address, decimals: 18, symbol: "AAPLon" } });
    expect(orderNoticeText(buy, { units: "5500000000000000", exact: true })).toEqual({ title: "Bought AAPLon", body: "Received 0.0055 AAPLon." });
  });
  test("filled, no exact amount -> about the quoted amount", () => {
    expect(orderNoticeText(sell({ stage: "filled" }), null).body).toBe("Received about 1.87 USDC.");
  });
  test("expired / cancelled", () => {
    const t = { title: "AAPLon order expired", body: "Nothing was traded. Your funds are still in your wallet." };
    expect(orderNoticeText(sell({ stage: "expired" }), null)).toEqual(t);
    expect(orderNoticeText(sell({ stage: "cancelled" }), null)).toEqual(t);
  });
  test("failed -> the record's error text", () => {
    expect(orderNoticeText(sell({ stage: "failed", error: "The order couldn't be filled." }), null)).toEqual({
      title: "AAPLon order failed",
      body: "The order couldn't be filled.",
    });
  });
});

describe("tap routing", () => {
  test("waits for the PIN lock, then opens the order once", () => {
    jest.resetModules();
    jest.doMock("react-redux", () => ({ useSelector: jest.fn() }));
    jest.doMock("@notifee/react-native", () => ({ __esModule: true, default: {}, EventType: { PRESS: 1 } }));
    jest.doMock("../orders/orderService", () => ({ orderWatcher: {} }));
    const { setAppLocked } = require("../../utils/appLock");
    const route = require("../orders/orderNotifyRoute");
    const { openPendingRwaOrder } = require("../orders/useRwaOrderBridge");
    const nav = { push: jest.fn(), navigate: jest.fn() };
    setAppLocked(true);
    expect(route.noteRwaOrderOpened({ data: { type: "rwa_order", orderId: "0xhash1", groupKey: "ondo:AAPL", side: "sell" } })).toBe(true);
    expect(openPendingRwaOrder(nav)).toBe(false);
    expect(nav.push).not.toHaveBeenCalled();
    setAppLocked(false);
    expect(openPendingRwaOrder(nav)).toBe(true);
    expect(nav.push).toHaveBeenCalledWith("RwaTrade", { key: "ondo:AAPL", side: "sell", orderId: "0xhash1" });
    expect(openPendingRwaOrder(nav)).toBe(false); // once
    // no group key -> RWA home; other notifications are ignored
    route.noteRwaOrderOpened({ type: "rwa_order", orderId: "x" });
    openPendingRwaOrder(nav);
    expect(nav.navigate).toHaveBeenCalledWith("RwaHome");
    expect(route.noteRwaOrderOpened({ data: { type: "perps_liquidation" } })).toBe(false);
  });
});

describe("one poller app-wide (service + two screens)", () => {
  test("two screens using useOrderTracker do not add pollers", async () => {
    jest.resetModules();
    jest.dontMock("../orders/orderService"); // mocked by the tap-routing test above
    // Minimal hook runtime: effects run immediately (React 19 has no matching test renderer here).
    jest.doMock("react", () => ({
      useState: (v) => [typeof v === "function" ? v() : v, () => {}],
      useRef: (v) => ({ current: v }),
      useEffect: (fn) => {
        fn();
      },
    }));
    jest.doMock("react-native", () => ({
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
      Platform: { OS: "android" },
    }));
    jest.doMock("@notifee/react-native", () => ({
      __esModule: true,
      default: { createChannel: jest.fn(async () => "rwa_orders"), displayNotification: jest.fn(async () => {}) },
      AndroidImportance: { DEFAULT: 3 },
    }));
    jest.doMock("react-native-snackbar", () => ({ __esModule: true, default: { show: jest.fn(), LENGTH_LONG: 0 } }));
    jest.doMock("@react-native-async-storage/async-storage", () => {
      const m = new Map();
      return { __esModule: true, default: { getItem: async (k) => (m.has(k) ? m.get(k) : null), setItem: async (k, v) => m.set(k, v) } };
    });
    const fetchOrderStatus = jest.fn(async () => ({ res: { status: "pending" } }));
    jest.doMock("../orders/executeOrder", () => ({ fetchOrderStatus }));
    jest.doMock("../api/balances", () => ({ tokenBalance: jest.fn(async () => "0"), withRpc: jest.fn() }));
    const store = require("../orders/orderStore");
    const { orderWatcher } = require("../orders/orderService");
    const { useOrderTracker } = require("../orders/useOrderTracker");
    await store.upsertOrder(WALLET, sell());
    orderWatcher.start();
    await orderWatcher.setWallet(WALLET);
    await flush();
    useOrderTracker(WALLET, true, { all: true }); // RWA home
    useOrderTracker(WALLET, true, { orderId: "0xhash1" }); // trade screen
    await flush();
    const afterMount = fetchOrderStatus.mock.calls.length;
    expect(afterMount).toBeLessThanOrEqual(2); // first tick (+ at most one "check now")
    for (let i = 0; i < 3; i += 1) {
      jest.advanceTimersByTime(POLL_MS);
      await flush(); // eslint-disable-line no-await-in-loop
    }
    expect(fetchOrderStatus.mock.calls.length - afterMount).toBe(3); // one call per 6 s, not one per screen
    orderWatcher.stop();
  });
});
