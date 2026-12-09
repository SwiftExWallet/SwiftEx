// App-wide Perps deposit / withdrawal watcher + notices (perps/funds). Everything external is
// mocked; nothing is signed or sent.

const mockStore = {};
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k) => Promise.resolve(k in mockStore ? mockStore[k] : null)),
    setItem: jest.fn((k, v) => {
      mockStore[k] = v;
      return Promise.resolve();
    }),
    removeItem: jest.fn((k) => {
      delete mockStore[k];
      return Promise.resolve();
    }),
  },
}));
jest.mock("../api/asterFunds", () => ({
  executeChainDeposit: jest.fn(),
  prepareChainDeposit: jest.fn(),
  withdrawWithMainWallet: jest.fn(),
  fetchWithdrawHistory: jest.fn(),
  withChainProvider: jest.fn(),
  getLatestNonce: jest.fn(() => Promise.resolve(5)),
  getPendingNonce: jest.fn(() => Promise.resolve(5)),
}));
jest.mock("../api/asterHistory", () => ({ fetchTransferHistory: jest.fn() }));
jest.mock("../api/asterAssets", () => {
  const chains = [{ chainId: 56, key: "BNB", name: "BNB Chain", native: "BNB" }];
  return { chainById: (id) => chains.find((c) => c.chainId === Number(id)) || chains[0], displayName: (n) => (n === "USDCE" ? "USDC.e" : n) };
});

const USER = "0x00000000000000000000000000000000000000aa";
const AGENT = { key: "agent" };
const DEP_KEY = "perps_deposit_pending";
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve(); // eslint-disable-line no-await-in-loop
};

// ---------- pure factory with fake trackers ----------
const fakeTracker = (initial = null) => {
  let record = initial;
  const listeners = new Set();
  const set = (r) => {
    record = r;
    listeners.forEach((fn) => fn(record));
  };
  const t = {
    get: () => record,
    set,
    patch: (p) => set({ ...record, ...p }),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load: jest.fn(() => Promise.resolve()),
    isActive: (r) => !!r && !r.creditedAt && !r.receivedAt && !r.failed,
    mayBeCredited: (r) => !!r && (!!r.confirmedAt || !!r.sentAt),
    stops: [],
    watch: jest.fn(() => {
      const stop = jest.fn();
      t.stops.push(stop);
      return stop;
    }),
    markNotified: jest.fn((startedAt, fields) => {
      if (record && record.startedAt === startedAt) t.patch(fields);
    }),
    isSending: () => false,
  };
  return t;
};
const fakeApp = (active = true) => {
  const listeners = new Set();
  return {
    active,
    isActive() {
      return this.active;
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(a) {
      this.active = a;
      listeners.forEach((fn) => fn(a));
    },
  };
};

const { createFundsWatcher } = require("../funds/fundsWatcher");
const { fundsNoticeText } = require("../funds/fundsNotice");

const makeWatcher = ({ dep = null, wd = null, active = true } = {}) => {
  const deposit = fakeTracker(dep);
  const withdraw = fakeTracker(wd);
  const app = fakeApp(active);
  const notify = jest.fn(() => Promise.resolve());
  const getAgent = jest.fn(() => Promise.resolve(AGENT));
  const w = createFundsWatcher({
    deposit,
    withdraw,
    getAgent,
    notify,
    texts: (kind, event, r) => fundsNoticeText(kind, event, r, "UNKNOWN"),
    appState: app,
    enabled: () => true,
    now: () => 1000,
  });
  return { w, deposit, withdraw, app, notify, getAgent };
};
const pendingDeposit = (extra = {}) => ({ user: USER, startedAt: 1, amount: "10", asset: "USDT", confirmedAt: 2, ...extra });
const pendingWithdraw = (extra = {}) => ({ user: USER, startedAt: 7, amount: "10", receive: "9.5", asset: "USDT", chainId: 56, phase: "requested", ...extra });

describe("funds watcher (fake trackers)", () => {
  test("nothing pending: no agent read, no checks, no notices", async () => {
    const { w, deposit, withdraw, getAgent, notify } = makeWatcher();
    w.start();
    w.setUser(USER);
    await flush();
    expect(getAgent).not.toHaveBeenCalled();
    expect(deposit.watch).not.toHaveBeenCalled();
    expect(withdraw.watch).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  test("pending deposit is checked on any screen; credited -> exactly one notice, checks stop", async () => {
    const { w, deposit, notify } = makeWatcher({ dep: pendingDeposit() });
    w.start();
    w.setUser(USER);
    await flush();
    expect(deposit.watch).toHaveBeenCalledTimes(1);
    expect(deposit.watch).toHaveBeenCalledWith(AGENT, USER);
    deposit.patch({ creditedAt: 5 });
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({
      kind: "deposit",
      event: "credited",
      title: "Deposit credited",
      body: "10 USDT is now in your Perps account.",
      toastOnly: false,
      sheet: false,
    });
    expect(deposit.get().notifiedAt).toBe(1000);
    expect(deposit.stops[0]).toHaveBeenCalled();
    deposit.patch({ creditedBalance: "20" }); // later updates of the same record
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test("withdrawal arrived: text with the chain name", async () => {
    const { w, withdraw, notify } = makeWatcher({ wd: pendingWithdraw() });
    w.start();
    w.setUser(USER);
    await flush();
    expect(withdraw.watch).toHaveBeenCalledTimes(1);
    withdraw.patch({ receivedAt: 9 });
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ title: "Withdrawal arrived", body: "9.5 USDT arrived in your wallet on BNB Chain." });
  });

  test("failed / status unknown use the tracker's own text, once each", async () => {
    const { w, deposit, notify } = makeWatcher({ dep: pendingDeposit({ confirmedAt: null, sentAt: 2 }) });
    w.start();
    w.setUser(USER);
    await flush();
    deposit.patch({ unknownStatus: true });
    deposit.patch({ unknownStatus: true, checking: false });
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ event: "unknown", title: "Deposit status unknown", body: "UNKNOWN" });
    expect(deposit.get().unknownNotifiedAt).toBe(1000);
    deposit.patch({ failed: { step: "deposit", text: "Aster reported this deposit as failed." } });
    await flush();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0]).toMatchObject({ event: "failed", title: "Deposit failed", body: "Aster reported this deposit as failed." });
  });

  test("records finished / already announced before start (relaunch, older version): no notice", async () => {
    const { w, deposit, withdraw, notify } = makeWatcher({
      dep: pendingDeposit({ creditedAt: 3 }), // finished before this version
      wd: pendingWithdraw({ failed: { text: "x" } }),
    });
    w.start();
    w.setUser(USER);
    await flush();
    deposit.patch({ creditedBalance: "1" });
    withdraw.patch({ status: "FAILED" });
    await flush();
    expect(notify).not.toHaveBeenCalled();
    const unknownSaved = makeWatcher({ dep: pendingDeposit({ confirmedAt: null, sentAt: 2, unknownStatus: true }) });
    unknownSaved.w.start();
    unknownSaved.w.setUser(USER);
    await flush();
    unknownSaved.deposit.patch({ checking: false });
    await flush();
    expect(unknownSaved.notify).not.toHaveBeenCalled();
  });

  test("background: checks stop; back in front: they start again", async () => {
    const { w, deposit, app } = makeWatcher({ dep: pendingDeposit() });
    w.start();
    w.setUser(USER);
    await flush();
    expect(deposit.watch).toHaveBeenCalledTimes(1);
    app.set(false);
    expect(deposit.stops[0]).toHaveBeenCalled();
    expect(w.isWatching("deposit")).toBe(false);
    app.set(true);
    await flush();
    expect(deposit.watch).toHaveBeenCalledTimes(2);
  });

  test("started in the background: no checks until the app is in front", async () => {
    const { w, deposit, app } = makeWatcher({ dep: pendingDeposit(), active: false });
    w.start();
    w.setUser(USER);
    await flush();
    expect(deposit.watch).not.toHaveBeenCalled();
    app.set(true);
    await flush();
    expect(deposit.watch).toHaveBeenCalledTimes(1);
  });

  test("Perps tab open: still one poller; finished -> no notice (the screen shows it); failure -> toast only", async () => {
    const { w, deposit, withdraw, notify } = makeWatcher({ dep: pendingDeposit(), wd: pendingWithdraw() });
    w.start();
    w.setUser(USER);
    await flush();
    w.setViewing(true);
    w.setAgent(AGENT, USER); // the Perps screen hands over the same key
    await flush();
    expect(deposit.watch).toHaveBeenCalledTimes(1);
    expect(withdraw.watch).toHaveBeenCalledTimes(1);
    deposit.patch({ creditedAt: 5 });
    await flush();
    expect(notify).not.toHaveBeenCalled();
    expect(deposit.get().notifiedAt).toBe(1000); // won't be announced later either
    withdraw.patch({ failed: { text: "Aster didn't complete it. Your funds stay in Perps." } });
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ event: "failed", toastOnly: true });
  });

  test("another wallet's record is not checked", async () => {
    const { w, deposit } = makeWatcher({ dep: pendingDeposit({ user: "0xbb" }) });
    w.start();
    w.setUser(USER);
    await flush();
    expect(deposit.watch).not.toHaveBeenCalled();
  });

  test("interrupted (not sent) deposit: no checks", async () => {
    const { w, deposit } = makeWatcher({ dep: pendingDeposit({ confirmedAt: null, interrupted: { text: "x" } }) });
    w.start();
    w.setUser(USER);
    await flush();
    expect(deposit.watch).not.toHaveBeenCalled();
  });
});

// ---------- the real deposit tracker (watchCredit unchanged) ----------
describe("funds watcher + real deposit tracker", () => {
  let T;
  let history;
  const record = { user: USER, chainId: 56, asset: "USDT", amount: "10", startedAt: 100, depositStartAt: 100, nonceBeforeDeposit: 5, sentAt: 110, confirmedAt: 120, depositHash: "0xabc" };

  const boot = () => {
    jest.resetModules();
    T = require("../storage/depositTracker");
    history = require("../api/asterHistory");
    const W = require("../storage/withdrawTracker");
    const { createFundsWatcher: create } = require("../funds/fundsWatcher");
    const notify = jest.fn(() => Promise.resolve());
    const app = fakeApp(true);
    const w = create({
      deposit: { get: T.getDepositRecord, subscribe: T.subscribeDeposit, load: T.loadDeposit, isActive: T.isDepositActive, mayBeCredited: T.mayBeCredited, watch: T.watchCredit, markNotified: T.markDepositNotified, isSending: T.isDepositSending },
      withdraw: { get: W.getWithdrawRecord, subscribe: W.subscribeWithdraw, load: W.loadWithdraw, isActive: W.isWithdrawActive, watch: W.watchWithdraw, markNotified: W.markWithdrawNotified, isSending: W.isWithdrawSending },
      getAgent: () => Promise.resolve(AGENT),
      texts: (kind, event, r) => require("../funds/fundsNotice").fundsNoticeText(kind, event, r, T.UNKNOWN_STATUS_TEXT),
      notify,
      appState: app,
      enabled: () => true,
    });
    return { w, notify, app };
  };

  // boot() calls jest.resetModules() and requires the real modules again. The first
  // load has to transform them, which on a cold CI runner (no Jest cache) can take
  // more than the 5 s test timeout. Load them once here, with a longer timeout, so
  // the tests below only pay for re-running already transformed modules.
  beforeAll(() => {
    require("../storage/depositTracker");
    require("../storage/withdrawTracker");
    require("../api/asterHistory");
    require("../funds/fundsWatcher");
    require("../funds/fundsNotice");
  }, 60000);

  beforeEach(() => {
    jest.useFakeTimers();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
  });
  afterEach(() => jest.useRealTimers());

  test("saved pending deposit -> credited by Aster's history -> one notice; relaunch -> no repeat", async () => {
    mockStore[DEP_KEY] = JSON.stringify(record);
    const a = boot();
    history.fetchTransferHistory.mockResolvedValue({ data: [{ type: "DEPOSIT", txHash: "0xABC", state: "SUCCESS", asset: "USDT", amount: "10", time: 130 }] });
    a.w.start();
    a.w.setUser(USER);
    await jest.advanceTimersByTimeAsync(1500); // watchCredit's first check (~1 s)
    expect(history.fetchTransferHistory).toHaveBeenCalledTimes(1);
    expect(a.notify).toHaveBeenCalledTimes(1);
    expect(a.notify.mock.calls[0][0]).toMatchObject({ title: "Deposit credited", body: "10 USDT is now in your Perps account." });
    await jest.advanceTimersByTimeAsync(60000);
    expect(history.fetchTransferHistory).toHaveBeenCalledTimes(1); // finished: no more checks
    expect(a.notify).toHaveBeenCalledTimes(1);
    expect(mockStore[DEP_KEY]).toBeUndefined(); // the tracker drops finished records

    const b = boot(); // relaunch
    b.w.start();
    b.w.setUser(USER);
    await jest.advanceTimersByTimeAsync(60000);
    expect(b.notify).not.toHaveBeenCalled();
    expect(history.fetchTransferHistory).not.toHaveBeenCalled();
  });

  test("no saved records: no network calls at all", async () => {
    const a = boot();
    a.w.start();
    a.w.setUser(USER);
    await jest.advanceTimersByTimeAsync(120000);
    expect(history.fetchTransferHistory).not.toHaveBeenCalled();
    expect(require("../api/asterFunds").fetchWithdrawHistory).not.toHaveBeenCalled();
  });

  test("in the background: no checks", async () => {
    mockStore[DEP_KEY] = JSON.stringify(record);
    const a = boot();
    history.fetchTransferHistory.mockResolvedValue({ data: [] });
    a.app.active = false;
    a.w.start();
    a.w.setUser(USER);
    await jest.advanceTimersByTimeAsync(120000);
    expect(history.fetchTransferHistory).not.toHaveBeenCalled();
    a.app.set(true); // resume: checks again (first one after ~1 s)
    await jest.advanceTimersByTimeAsync(1500);
    expect(history.fetchTransferHistory).toHaveBeenCalledTimes(1);
  });
});

describe("tap routing", () => {
  test("notice data -> pending open, taken once", () => {
    jest.resetModules();
    const R = require("../funds/fundsNotifyRoute");
    expect(R.noteFundsOpened({ data: { type: "rwa_order" } })).toBe(false);
    expect(R.noteFundsOpened({ data: { type: "perps_funds", kind: "withdraw", sheet: "1" } })).toBe(true);
    expect(R.takePendingFundsOpen()).toMatchObject({ kind: "withdraw", sheet: true });
    expect(R.takePendingFundsOpen()).toBe(null);
  });
});
