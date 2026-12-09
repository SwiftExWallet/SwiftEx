// Stellar deposit status (Submitted -> Circle attested -> Waiting for relayer -> Credited), the
// tracker integration (persistence across a relaunch, delay text, never "failed" on a guess) and
// that EVM deposit records are untouched by the Stellar code. Nothing is signed or sent.
jest.mock("../../earn/config", () => {
  const { Networks } = jest.requireActual("@stellar/stellar-sdk/axios");
  return { getEarnEnvironment: () => ({ network: "mainnet", networkPassphrase: Networks.PUBLIC, rpcUrl: "https://rpc.example", horizonUrl: "https://h.example" }) };
});
jest.mock("../../earn/service", () => ({ signXdr: jest.fn(), submitSigned: jest.fn() }));
jest.mock("../../utilities/TokenUtils", () => ({ CHAINS: {} }));
jest.mock("../../utilities/evmTxManager", () => ({ fustionEvmTxManager: jest.fn() }));
jest.mock("../api/asterWithdrawSigner", () => ({ signAsterWithdrawRequest: jest.fn() }));
jest.mock("../api/asterSigned", () => ({ asterSignedRequest: jest.fn(), getServerNowMs: () => Date.now(), syncServerTime: jest.fn(), nextNonceMicros: () => 1 }));
jest.mock("../api/asterPublic", () => ({ asterFetch: jest.fn() }));

const mockStore = {};
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k) => (k in mockStore ? mockStore[k] : null)),
  setItem: jest.fn(async (k, v) => {
    mockStore[k] = v;
  }),
  removeItem: jest.fn(async (k) => {
    delete mockStore[k];
  }),
}));
const mockTx = { status: "NOT_FOUND" };
const mockIris = { state: "pending" };
jest.mock("../stellar/stellarDeposit", () => {
  const actual = jest.requireActual("../stellar/stellarDeposit");
  return {
    ...actual,
    getStellarTxStatus: jest.fn(async () => mockTx.status),
    fetchIrisMessage: jest.fn(async () => ({ ...mockIris })),
    stellarTxHash: jest.fn(() => "ab".repeat(32)),
  };
});
const mockHistory = { rows: [] };
jest.mock("../api/asterHistory", () => ({ fetchTransferHistory: jest.fn(async () => ({ data: mockHistory.rows })) }));

const { PERPS_STELLAR } = require("../config");
const St = require("../stellar/stellarDepositState");
const { quoteStellarDeposit } = require("../stellar/stellarDeposit");

const USER = "0x6ad7a4c1f113f65af139831d7d78eaac6b9a4ea0";
const SUSER = require("@stellar/stellar-sdk/axios").Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)).publicKey();
const quote = quoteStellarDeposit({ amount: "2" });
const T0 = 1_800_000_000_000;
const rec = (over = {}) => ({ ...St.newStellarRecord({ user: USER, stellarUser: SUSER, quote, hash: "ab".repeat(32), validUntil: T0 + 300000, now: T0 }), ...over });
const creditRow = (amount, time = T0 + 120000) => ({ type: "DEPOSIT", asset: "USDC", amount: String(amount), state: "SUCCESS", time, txHash: "0xrelay" });

describe("state machine (pure)", () => {
  test("new record: Stellar source, USDC credited via Arbitrum, amounts", () => {
    const r = rec();
    expect(r).toMatchObject({ source: "stellar", user: USER, stellarUser: SUSER, asset: "USDC", amount: "2", receiveMin: "1.94", receiveMax: "1.99", stellarHash: "ab".repeat(32) });
    expect(St.stellarStage(r)).toBe("submitting");
    expect(St.stellarStage({ ...r, sentAt: T0 })).toBe("submitted");
  });

  test("happy path: submitted -> attested -> waiting -> credited", () => {
    let r = rec({ sentAt: T0 });
    let p = St.stellarDepositTick(r, { txStatus: "SUCCESS", now: T0 + 5000 });
    expect(p).toMatchObject({ confirmedAt: T0 + 5000 });
    r = { ...r, ...p };
    expect(St.stellarNeeds(r)).toEqual({ tx: false, iris: true, history: true });
    p = St.stellarDepositTick(r, { iris: { state: "pending" }, history: [], now: T0 + 20000 });
    expect(p).toBeNull();
    p = St.stellarDepositTick(r, { iris: { state: "complete" }, history: [], now: T0 + 45000 });
    expect(p).toEqual({ attestedAt: T0 + 45000 });
    r = { ...r, ...p };
    expect(St.stellarStage(r)).toBe("attested");
    p = St.stellarDepositTick(r, { history: [creditRow("1.98")], now: T0 + 90000 });
    expect(p).toMatchObject({ creditedAt: T0 + 90000, creditedAmount: "1.98" });
    expect(St.stellarStage({ ...r, ...p })).toBe("credited");
  });

  test("credit row must be USDC, a DEPOSIT, within [net - maxRelay, net], after the start", () => {
    const r = rec({ confirmedAt: T0 + 5000, attestedAt: T0 + 45000 });
    expect(St.matchesStellarCredit(creditRow("1.94"), r)).toBe(true);
    expect(St.matchesStellarCredit(creditRow("1.99"), r)).toBe(true);
    expect(St.matchesStellarCredit(creditRow("1.93"), r)).toBe(false);
    expect(St.matchesStellarCredit(creditRow("2"), r)).toBe(false);
    expect(St.matchesStellarCredit({ ...creditRow("1.98"), asset: "USDT" }, r)).toBe(false);
    expect(St.matchesStellarCredit({ ...creditRow("1.98"), type: "WITHDRAW" }, r)).toBe(false);
    expect(St.matchesStellarCredit(creditRow("1.98", T0 - 10 * 60000), r)).toBe(false);
  });

  test("relayer late: 'delayed' after relayDelayMs (funds safe), then still credits", () => {
    const r = rec({ sentAt: T0, confirmedAt: T0 + 5000, attestedAt: T0 + 45000 });
    expect(St.stellarDepositTick(r, { history: [], now: T0 + 45000 + PERPS_STELLAR.relayDelayMs - 1 })).toBeNull();
    const p = St.stellarDepositTick(r, { history: [], now: T0 + 45000 + PERPS_STELLAR.relayDelayMs + 1 });
    expect(p).toEqual({ relayDelayed: true });
    const d = { ...r, ...p };
    expect(St.stellarStage(d)).toBe("delayed");
    expect(St.stellarDepositTick(d, { history: [creditRow("1.95")], now: T0 + 3600000 })).toMatchObject({ creditedAt: T0 + 3600000, relayDelayed: false });
  });

  test("Iris slow: flag after irisTimeoutMs, never failed", () => {
    const r = rec({ sentAt: T0, confirmedAt: T0 + 5000 });
    const p = St.stellarDepositTick(r, { iris: { state: "pending" }, history: [], now: T0 + 5000 + PERPS_STELLAR.irisTimeoutMs + 1 });
    expect(p).toEqual({ irisSlow: true });
    expect(St.stellarStage({ ...r, ...p })).toBe("submitted");
  });

  test("Stellar tx FAILED -> failed; NOT_FOUND only after expiry -> failed (nothing sent); ERROR -> no change", () => {
    const r = rec({ sentAt: T0 });
    expect(St.stellarDepositTick(r, { txStatus: "FAILED", now: T0 + 5000 }).failed.text).toMatch(/failed/);
    expect(St.stellarDepositTick(r, { txStatus: "NOT_FOUND", now: T0 + 60000 })).toBeNull(); // may still land
    expect(St.stellarDepositTick(r, { txStatus: "ERROR", now: T0 + 10 * 3600000 })).toBeNull();
    const late = St.stellarDepositTick(r, { txStatus: "NOT_FOUND", now: T0 + 300000 + 61000 });
    expect(late.failed).toMatchObject({ nothingSent: true });
  });

  test("EVM deposit records are ignored by the Stellar code", () => {
    const evm = { user: USER, chainId: 56, asset: "USDT", amount: "5", startedAt: T0 };
    expect(St.isStellarRecord(evm)).toBe(false);
    expect(St.stellarDepositTick(evm, { txStatus: "SUCCESS", iris: { state: "complete" }, history: [creditRow("5")], now: T0 })).toBeNull();
    expect(St.stellarNeeds(evm)).toEqual({ tx: false, iris: false, history: false });
  });
});

describe("tracker integration", () => {
  const STORAGE_KEY = "perps_deposit_pending";
  let tracker;
  beforeEach(() => {
    jest.resetModules();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    mockTx.status = "NOT_FOUND";
    mockIris.state = "pending";
    mockHistory.rows = [];
  });
  const load = () => {
    tracker = require("../storage/depositTracker");
    return tracker;
  };

  test("submit: record saved with hash BEFORE sending, then confirmed; persisted (no signed XDR stored)", async () => {
    const t = load();
    let savedBeforeSubmit = null;
    const submit = jest.fn(async () => {
      savedBeforeSubmit = mockStore[STORAGE_KEY];
      return "ab".repeat(32);
    });
    const statuses = ["NOT_FOUND", "SUCCESS"];
    const res = await t.startStellarDeposit({
      user: USER,
      stellarUser: SUSER,
      quote,
      signedXdr: "SIGNED-XDR-SECRET-LOOKING",
      validUntil: Date.now() + 300000,
      deps: { submit, status: async () => statuses.shift() || "SUCCESS", sleep: async () => {}, hash: () => "ab".repeat(32) },
    });
    expect(res).toEqual({ ok: true });
    expect(submit).toHaveBeenCalledWith("SIGNED-XDR-SECRET-LOOKING");
    expect(JSON.parse(savedBeforeSubmit)).toMatchObject({ source: "stellar", stellarHash: "ab".repeat(32), sentAt: null });
    const r = t.getDepositRecord();
    expect(r.sentAt).toBeTruthy();
    expect(r.confirmedAt).toBeTruthy();
    expect(mockStore[STORAGE_KEY]).not.toMatch(/SIGNED-XDR/);
    // One deposit at a time (EVM or Stellar).
    expect(await t.startStellarDeposit({ user: USER, stellarUser: SUSER, quote, signedXdr: "x", deps: { submit } })).toMatchObject({ ok: false });
    expect(await t.depositBlockReason(USER, { chainId: 56, key: "BNB" })).toMatch(/already in progress/);
  });

  test("RPC refuses the tx -> failed, nothing sent; network error -> kept (decided by hash later)", async () => {
    let t = load();
    const refused = await t.startStellarDeposit({ user: USER, stellarUser: SUSER, quote, signedXdr: "x", deps: { submit: async () => { throw new Error("txBadSeq"); }, sleep: async () => {}, hash: () => "cd".repeat(32) } });
    expect(refused.ok).toBe(false);
    expect(t.getDepositRecord().failed).toMatchObject({ nothingSent: true });
    jest.resetModules();
    t = load();
    const unsure = await t.startStellarDeposit({ user: USER, stellarUser: SUSER, quote, signedXdr: "x", deps: { submit: async () => { throw new Error("Network Error"); }, sleep: async () => {}, hash: () => "ef".repeat(32) } });
    expect(unsure.ok).toBe(true);
    expect(t.getDepositRecord()).toMatchObject({ stellarHash: "ef".repeat(32), failed: null });
    expect(mockStore[STORAGE_KEY]).toBeTruthy();
  });

  test("relaunch: record restored; EVM nonce tracking not used; watchCredit walks attested -> credited", async () => {
    jest.useFakeTimers();
    const now = Date.now();
    mockStore[STORAGE_KEY] = JSON.stringify({ ...rec(), startedAt: now - 60000, validUntil: now + 240000, sentAt: now - 59000 });
    const nonceSpy = jest.spyOn(require("../api/asterFunds"), "getPendingNonce"); // same instance the tracker loads
    const latestSpy = jest.spyOn(require("../api/asterFunds"), "getLatestNonce");
    const t = load();
    await t.__test.load();
    expect(t.getDepositRecord()).toMatchObject({ source: "stellar", stellarHash: "ab".repeat(32) });
    expect(t.getDepositRecord().interrupted).toBeFalsy();
    const stop = t.watchCredit({ key: "agent" }, USER);
    mockTx.status = "SUCCESS";
    await jest.advanceTimersByTimeAsync(1100);
    expect(t.getDepositRecord().confirmedAt).toBeTruthy();
    mockIris.state = "complete";
    await jest.advanceTimersByTimeAsync(10100);
    expect(t.getDepositRecord().attestedAt).toBeTruthy();
    mockHistory.rows = [creditRow("1.97", Date.now())];
    await jest.advanceTimersByTimeAsync(10100);
    expect(t.getDepositRecord().creditedAt).toBeTruthy();
    expect(mockStore[STORAGE_KEY]).toBeUndefined(); // finished records are not kept
    expect(nonceSpy).not.toHaveBeenCalled();
    expect(latestSpy).not.toHaveBeenCalled();
    stop();
    jest.useRealTimers();
  });

  test("relaunch long after: still attested, relayer missing -> 'delayed', not failed", async () => {
    jest.useFakeTimers();
    const now = Date.now();
    mockStore[STORAGE_KEY] = JSON.stringify({ ...rec(), startedAt: now - 3600000, sentAt: now - 3599000, confirmedAt: now - 3598000, attestedAt: now - 3550000 });
    const t = load();
    await t.__test.load();
    const stop = t.watchCredit({ key: "agent" }, USER);
    await jest.advanceTimersByTimeAsync(1100);
    const r = t.getDepositRecord();
    expect(r.relayDelayed).toBe(true);
    expect(r.failed).toBeFalsy();
    expect(St.stellarStage(r)).toBe("delayed");
    stop();
    jest.useRealTimers();
  });
});
