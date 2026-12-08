// Add margin estimate, fresh alert snapshots (reason, liquidationPrice, rate cap, debounce) and
// alert-tap routing.
import {
  estimateLiqPrice,
  collateralForLiq,
  marginNeededFor,
  quickAmounts,
  liqAfterAdding,
  positionCollateral,
  marginModelFor,
  liqDistance,
  displayLiqPrice,
} from "../utils/liqMath";
import { buildSnapshot, contractReason, SNAPSHOT_REASONS } from "../alerts/snapshot";
import { createAlertsSyncer, createForceDebouncer, RATE_MAX, RATE_WINDOW_MS } from "../alerts/syncer";
import {
  perpsAlertRoute,
  findAlertPosition,
  notePerpsAlertOpened,
  takePendingPerpsOpen,
  requestPerpsScreenAction,
  getPerpsScreenAction,
  consumePerpsScreenAction,
} from "../alerts/notificationRoute";

// The liquidated ETH long: 0.302 ETH, entry 1687.9, cross balance 8.8788, maint 0.682.
const ETH = { qty: 0.302, entry: 1687.9, mark: 1687.9, maintMargin: 0.682, collateral: 8.8788 };

describe("liquidation estimate (server maths)", () => {
  test("ETH long example -> ≈ 1660.72", () => {
    expect(estimateLiqPrice(ETH)).toBeCloseTo(1660.72, 1);
  });

  test("at the estimate, maintenance / equity = 1", () => {
    const p = estimateLiqPrice(ETH);
    const equity = ETH.collateral + ETH.qty * (p - ETH.entry);
    const maint = (ETH.maintMargin * p) / ETH.mark;
    expect(maint / equity).toBeCloseTo(1, 6);
  });

  test("short: liquidation above entry, and adding margin moves it up", () => {
    const s = { qty: -0.302, entry: 1687.9, mark: 1687.9, maintMargin: 0.682, collateral: 8.8788 };
    const p = estimateLiqPrice(s);
    expect(p).toBeGreaterThan(1687.9);
    const equity = s.collateral + s.qty * (p - s.entry);
    expect((s.maintMargin * p) / s.mark / equity).toBeCloseTo(1, 6);
    expect(estimateLiqPrice({ ...s, collateral: s.collateral + 10 })).toBeGreaterThan(p);
  });

  test("adding $10 to the ETH long: 1660.72 -> ≈ 1627.6", () => {
    const r = liqAfterAdding(ETH, "10");
    expect(r.from).toBeCloseTo(1660.72, 1);
    expect(r.to).toBeCloseTo(1627.6, 0);
  });

  test("collateralForLiq is the inverse of estimateLiqPrice", () => {
    const p = estimateLiqPrice(ETH);
    expect(collateralForLiq({ ...ETH, liqPrice: p })).toBeCloseTo(ETH.collateral, 6);
  });

  test("bad input -> null; fully covered long has no liquidation price", () => {
    expect(estimateLiqPrice({ ...ETH, qty: 0 })).toBeNull();
    expect(estimateLiqPrice({ ...ETH, mark: "x" })).toBeNull();
    expect(estimateLiqPrice({ ...ETH, collateral: 600 })).toBeNull(); // 1x long: price can't go below 0
  });

  test("quick amounts: 3% / 10% / 20% away, rounded up to cents, capped by max", () => {
    const need3 = marginNeededFor(ETH, 0.03);
    const need10 = marginNeededFor(ETH, 0.1);
    expect(need3).toBeGreaterThan(0);
    expect(need10).toBeGreaterThan(need3);
    // after adding need3 the liquidation is (at least) 3% below the mark
    const liq3 = estimateLiqPrice({ ...ETH, collateral: ETH.collateral + need3 });
    expect(liqDistance(liq3, ETH.mark)).toBeGreaterThanOrEqual(0.03 - 1e-9);
    expect(Math.round(need3 * 100)).toBe(need3 * 100);
    const all = quickAmounts(ETH);
    expect(all.map((x) => x.pct)).toEqual([0.03, 0.1, 0.2]);
    expect(quickAmounts(ETH, { max: need10 }).map((x) => x.pct)).toEqual([0.03, 0.1]);
    expect(quickAmounts(ETH, { max: 0 })).toEqual([]);
    // already far from liquidation: nothing needed
    expect(marginNeededFor({ ...ETH, collateral: 400 }, 0.1)).toBe(0);
  });

  test("Aster's liquidation price is the 'from', the estimate's change is added", () => {
    const r = liqAfterAdding(ETH, "10", "1655.00");
    const d = estimateLiqPrice({ ...ETH, collateral: ETH.collateral + 10 }) - estimateLiqPrice(ETH);
    expect(r.from).toBe(1655);
    expect(r.to).toBeCloseTo(1655 + d, 6);
  });

  test("cross collateral: assets × price × discount + other cross positions' uPnL − maint", () => {
    const acct = {
      assets: [
        { asset: "USDT", crossWalletBalance: "8", price: "1", discount: "1" },
        { asset: "BNB", crossWalletBalance: "1", price: "600", discount: "0.95" },
      ],
      positions: [
        { symbol: "ETHUSDT", positionAmt: "0.302", entryPrice: "1687.9", markPrice: "1687.9", maintMargin: "0.682", marginType: "cross" },
        { symbol: "BTCUSDT", positionAmt: "-0.001", entryPrice: "90000", markPrice: "89000", maintMargin: "0.4", marginType: "cross" },
        { symbol: "SOLUSDT", positionAmt: "1", entryPrice: "100", markPrice: "90", maintMargin: "0.5", marginType: "isolated", isolatedWallet: "20" },
      ],
    };
    const c = positionCollateral(acct, acct.positions[0]);
    expect(c.collateral).toBeCloseTo(8 + 570 + (1 - 0.4), 6);
    expect(c.maintMargin).toBeCloseTo(0.682, 6);
    expect(positionCollateral(acct, acct.positions[2])).toEqual({ collateral: 20, maintMargin: 0.5 });
  });

  test("marginModelFor reproduces Aster's liquidation price; falls back to the server estimate", () => {
    const p = { symbol: "ETHUSDT", positionAmt: "0.302", entryPrice: "1687.9", markPrice: "1687.9", marginType: "cross", liquidationPrice: "1650" };
    const snap = {
      assets: [{ asset: "USDT", crossWalletBalance: "8.8788", price: "1", discount: "1" }],
      positions: [{ symbol: "ETHUSDT", positionAmt: "0.302", entryPrice: "1687.9", markPrice: "1687.9", maintMargin: "0.682", marginType: "cross" }],
    };
    const m = marginModelFor(p, snap);
    expect(estimateLiqPrice(m)).toBeCloseTo(1650, 6);
    expect(m.isolated).toBe(false);
    const noAster = marginModelFor({ ...p, liquidationPrice: "0" }, snap);
    expect(noAster.collateral).toBeCloseTo(8.8788, 6);
    expect(estimateLiqPrice(noAster)).toBeCloseTo(1660.72, 1);
    const iso = marginModelFor(
      { symbol: "ETHUSDT", positionAmt: "-0.01", entryPrice: "1700", markPrice: "1700", marginType: "isolated", isolatedWallet: "3.4", liquidationPrice: "0" },
      { assets: [], positions: [{ symbol: "ETHUSDT", positionAmt: "-0.01", entryPrice: "1700", markPrice: "1700", maintMargin: "0.068", marginType: "isolated", isolatedWallet: "3.4" }] }
    );
    expect(iso).toMatchObject({ isolated: true, collateral: 3.4, maintMargin: 0.068, asterLiq: null });
  });
});

describe("snapshot: reason + liquidationPrice", () => {
  const raw = (liq) => ({
    account: { assets: [{ asset: "USDT", crossWalletBalance: "8.8788" }], positions: [{ symbol: "ETHUSDT", maintMargin: "0.682", positionSide: "BOTH" }] },
    positionRisk: [
      { symbol: "ETHUSDT", positionAmt: "0.302", entryPrice: "1687.9", markPrice: "1687.9", marginType: "cross", positionSide: "BOTH", ...(liq === undefined ? {} : { liquidationPrice: liq }) },
    ],
  });

  test("liquidationPrice is passed through as a string", () => {
    const s = buildSnapshot({ ...raw("1660.72000000"), multiAssets: false });
    expect(s.account.positions[0].liquidationPrice).toBe("1660.72000000");
  });

  test('missing or "0" liquidationPrice is left out', () => {
    expect(buildSnapshot(raw(undefined)).account.positions[0]).not.toHaveProperty("liquidationPrice");
    expect(buildSnapshot(raw("0")).account.positions[0]).not.toHaveProperty("liquidationPrice");
    expect(buildSnapshot(raw("0.00000000")).account.positions[0]).not.toHaveProperty("liquidationPrice");
    expect(buildSnapshot(raw("")).account.positions[0]).not.toHaveProperty("liquidationPrice");
  });

  test("reasons map onto the server's list", () => {
    SNAPSHOT_REASONS.forEach((r) => expect(contractReason(r)).toBe(r));
    ["poll", "app-start", "refresh", "alerts-on", "mute", "unmute", undefined].forEach((r) =>
      expect(contractReason(r)).toBe("foreground")
    );
  });
});

const USER = "0x6Ad7A4C1F113F65aF139831D7D78EAAc6b9a4eA0";
const rawWith = (amt, liq = "1660.72") => ({
  account: { assets: [{ asset: "USDT", crossWalletBalance: "8.8788" }], positions: [{ symbol: "ETHUSDT", maintMargin: "0.682", positionSide: "BOTH" }] },
  positionRisk: [{ symbol: "ETHUSDT", positionAmt: amt, entryPrice: "1687.9", markPrice: "1687.9", marginType: "cross", positionSide: "BOTH", liquidationPrice: liq }],
});
const setup = (over = {}) => {
  let t = 5_000_000;
  const scheduled = [];
  const deps = {
    enabled: () => true,
    now: () => t,
    platform: "android",
    getToken: jest.fn(async () => "tok"),
    getAgent: jest.fn(async () => ({ address: "0xagent" })),
    loadRaw: jest.fn(async () => rawWith("0.302")),
    loadMode: jest.fn(async () => false),
    loadPrices: jest.fn(async () => ({})),
    post: jest.fn(async () => ({ status: 200 })),
    del: jest.fn(async () => ({ status: 200 })),
    saveWallet: jest.fn(async () => {}),
    loadWallet: jest.fn(async () => USER),
    log: jest.fn(),
    schedule: jest.fn((fn, ms) => scheduled.push({ fn, ms })),
    getPrefs: jest.fn(async () => ({ enabled: true, muted: [] })),
    saveMuted: jest.fn(async () => {}),
    ...over,
  };
  return { s: createAlertsSyncer(deps), deps, scheduled, advance: (ms) => (t += ms), now: () => t };
};

describe("syncer: reason, liquidationPrice, close, rate cap", () => {
  test("body carries the contract reason and Aster's liquidation price", async () => {
    const { s, deps } = setup();
    const r = await s.sync({ reason: "margin", force: true, user: USER });
    expect(r).toMatchObject({ sent: true, reason: "margin", positions: 1 });
    const body = deps.post.mock.calls[0][0];
    expect(body.reason).toBe("margin");
    expect(body.account.positions[0].liquidationPrice).toBe("1660.72");
    await s.sync({ reason: "poll", force: true, user: USER });
    expect(deps.post.mock.calls[1][0].reason).toBe("foreground");
  });

  test("closing the last position sends positions: []", async () => {
    const { s, deps } = setup({ loadRaw: jest.fn(async () => rawWith("0")) });
    expect(await s.sync({ reason: "close", force: true, user: USER })).toMatchObject({ sent: true, positions: 0 });
    expect(deps.post.mock.calls[0][0]).toMatchObject({ reason: "close", account: { positions: [] } });
  });

  test("snapshotAt is the send time (within the server's 10 min window)", async () => {
    const { s, deps, now } = setup();
    await s.sync({ reason: "foreground", force: true, user: USER });
    expect(Math.abs(deps.post.mock.calls[0][0].snapshotAt - now())).toBeLessThan(10 * 60 * 1000);
  });

  test(`at most ${RATE_MAX} uploads per minute; a forced one waits for the window`, async () => {
    const { s, deps, scheduled, advance } = setup();
    for (let i = 0; i < RATE_MAX; i++) {
      // eslint-disable-next-line no-await-in-loop
      expect(await s.sync({ reason: "order", force: true, user: USER })).toMatchObject({ sent: true });
      advance(1000);
    }
    expect(await s.sync({ reason: "close", force: true, user: USER })).toMatchObject({ sent: false, skipped: "rate" });
    expect(deps.post).toHaveBeenCalledTimes(RATE_MAX);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].ms).toBe(RATE_WINDOW_MS - RATE_MAX * 1000);
    advance(scheduled[0].ms);
    scheduled[0].fn();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); // eslint-disable-line no-await-in-loop
    expect(deps.post).toHaveBeenCalledTimes(RATE_MAX + 1);
    expect(deps.post.mock.calls[RATE_MAX][0].reason).toBe("close");
  });
});

describe("forced upload debounce", () => {
  test("a burst is one upload with the most specific reason and the newest data", async () => {
    const timers = [];
    const send = jest.fn(async (o) => ({ sent: true, reason: o.reason }));
    const d = createForceDebouncer(send, {
      ms: 1500,
      schedule: (fn) => timers.push(fn) && timers.length,
      cancel: () => {},
    });
    const a = d({ reason: "foreground", user: USER });
    const b = d({ reason: "close", user: USER, raw: "r1" });
    const c = d({ reason: "order", user: USER, raw: "r2" });
    timers[timers.length - 1]();
    const res = await Promise.all([a, b, c]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ reason: "close", raw: "r2", user: USER });
    res.forEach((r) => expect(r).toEqual({ sent: true, reason: "close" }));
  });
});

describe("alert tap routing", () => {
  const data = (over) => ({ type: "perps_liquidation", screen: "perps", symbol: "ETHUSDT", side: "LONG", kind: "isolated", level: "1", state: "warn", liqPrice: "1660.7", ...over });

  test("level 1 / 2 -> Add margin; level 3 / liquidated -> review; no level -> open", () => {
    expect(perpsAlertRoute(data({ level: "1" }))).toMatchObject({ action: "addMargin", symbol: "ETHUSDT", side: "LONG", kind: "isolated", level: 1 });
    expect(perpsAlertRoute(data({ level: "2", state: "danger" })).action).toBe("addMargin");
    expect(perpsAlertRoute(data({ level: "3", state: "danger" })).action).toBe("review");
    expect(perpsAlertRoute(data({ level: "2", state: "liquidated" })).action).toBe("review");
    expect(perpsAlertRoute({ type: "perps_liquidation", symbol: "ETHUSDT" }).action).toBe("open");
    expect(perpsAlertRoute({ type: "price_alert" })).toBeNull();
    expect(perpsAlertRoute(data({ side: "", kind: "cross", symbol: "" }))).toMatchObject({ side: null, kind: "cross", symbol: null });
  });

  const positions = [
    { symbol: "ETHUSDT", positionAmt: "0.302", markPrice: "1680", marginType: "cross", positionSide: "BOTH" },
    { symbol: "BTCUSDT", positionAmt: "-0.01", markPrice: "90000", marginType: "cross", positionSide: "BOTH" },
    { symbol: "ETHUSDT", positionAmt: "-0.5", markPrice: "1680", marginType: "isolated", positionSide: "BOTH" },
  ];

  test("isolated alert -> that symbol + side; never a cross row", () => {
    expect(findAlertPosition(perpsAlertRoute(data({ side: "SHORT" })), positions)).toBe(positions[2]);
    expect(findAlertPosition(perpsAlertRoute(data({ side: "LONG" })), positions)).toBeNull();
  });

  test("cross alert -> that symbol, or the largest cross position when no symbol", () => {
    expect(findAlertPosition(perpsAlertRoute(data({ kind: "cross", side: "" })), positions)).toBe(positions[0]);
    expect(findAlertPosition(perpsAlertRoute(data({ kind: "cross", side: "", symbol: "" })), positions)).toBe(positions[1]);
    expect(findAlertPosition(perpsAlertRoute(data({ kind: "cross" })), [])).toBeNull();
  });

  test("a tap is recorded with its route; the screen action is one-shot", () => {
    expect(notePerpsAlertOpened({ data: data({ level: "3", state: "liquidated" }) })).toBe(true);
    const p = takePendingPerpsOpen();
    expect(p).toMatchObject({ action: "review", symbol: "ETHUSDT" });
    expect(takePendingPerpsOpen()).toBeNull();
    expect(notePerpsAlertOpened({ data: { type: "other" } })).toBe(false);
    requestPerpsScreenAction(p);
    const a = getPerpsScreenAction();
    expect(a).toMatchObject({ action: "review" });
    consumePerpsScreenAction(a);
    expect(getPerpsScreenAction()).toBeNull();
    requestPerpsScreenAction({ action: "open" });
    expect(getPerpsScreenAction()).toBeNull();
  });
});

describe("row liquidation price", () => {
  const iso = { symbol: "ETHUSDT", positionAmt: "0.003", entryPrice: "2000", markPrice: "2000", marginType: "isolated", isolatedWallet: "0.6", positionSide: "BOTH" };
  const snap = { assets: [], positions: [{ symbol: "ETHUSDT", positionAmt: "0.003", marginType: "isolated", isolatedWallet: "0.6", maintMargin: "0.03" }] };
  it("uses Aster's price when it gives one", () => {
    expect(displayLiqPrice({ ...iso, liquidationPrice: "1810.5" }, snap)).toBe(1810.5);
  });
  it("falls back to the estimate when Aster reports 0", () => {
    const v = displayLiqPrice({ ...iso, liquidationPrice: "0" }, snap);
    // (0.6 - 0.003*2000) / (0.03/2000 - 0.003) = 1809.05
    expect(v).toBeCloseTo(1809.05, 1);
  });
  it("is null without data", () => {
    expect(displayLiqPrice(null, snap)).toBeNull();
  });
});

describe("alert taps wait for the PIN lock", () => {
  const { setAppLocked, isAppLocked, onAppLockChange } = require("../../utils/appLock");
  afterEach(() => setAppLocked(false));
  it("tracks the lock and notifies only on change", () => {
    const seen = [];
    const off = onAppLockChange((v) => seen.push(v));
    setAppLocked(true);
    setAppLocked(true);
    expect(isAppLocked()).toBe(true);
    setAppLocked(false);
    off();
    setAppLocked(true);
    expect(seen).toEqual([true, false]);
  });
  it("keeps a tapped action alive while the user types the PIN (up to 5 min)", () => {
    const now = Date.now();
    const spy = jest.spyOn(Date, "now").mockReturnValue(now);
    requestPerpsScreenAction({ action: "addMargin", symbol: "ETHUSDT" });
    spy.mockReturnValue(now + 3 * 60 * 1000);
    expect(getPerpsScreenAction()).not.toBeNull();
    spy.mockReturnValue(now + 6 * 60 * 1000);
    expect(getPerpsScreenAction()).toBeNull();
    spy.mockRestore();
    consumePerpsScreenAction();
  });
});
