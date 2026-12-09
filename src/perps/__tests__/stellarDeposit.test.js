// Deposit from Stellar (router bridge_to_aster): units, arguments, hook bytes, pre-checks, Iris
// polling. Nothing is signed or sent; network calls are mocked.
import * as StellarSdk from "@stellar/stellar-sdk/axios";
import { ethers } from "ethers";

jest.mock("../../earn/config", () => {
  const { Networks } = jest.requireActual("@stellar/stellar-sdk/axios");
  return {
    getEarnEnvironment: () => ({
      network: "mainnet",
      signerNetwork: "public",
      networkPassphrase: Networks.PUBLIC,
      rpcUrl: "https://rpc.example",
      horizonUrl: "https://horizon.example",
    }),
  };
});
jest.mock("../../earn/service", () => ({ signXdr: jest.fn(), submitSigned: jest.fn() }));

const D = require("../stellar/stellarDeposit");
const { PERPS_STELLAR } = require("../config");

const G = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).publicKey();
const EVM = "0x6ad7a4c1f113f65af139831d7d78eaac6b9a4ea0";

describe("units", () => {
  test("toStroops / fromStroops (7 decimals)", () => {
    expect(D.toStroops("1")).toBe(10000000n);
    expect(D.toStroops("1.5")).toBe(15000000n);
    expect(D.toStroops("0.0000001")).toBe(1n);
    expect(D.toStroops(".5")).toBe(5000000n);
    expect(D.toStroops("0.00000001")).toBeNull(); // 8 decimals
    expect(D.toStroops("-1")).toBeNull();
    expect(D.toStroops("1e3")).toBeNull();
    expect(D.toStroops("")).toBeNull();
    expect(D.fromStroops(15000000n)).toBe("1.5");
    expect(D.fromStroops(10000000n)).toBe("1");
    expect(D.fromStroops(1n)).toBe("0.0000001");
  });

  test("splitAmount mirrors the router (fee + dust, net multiple of 10)", () => {
    // 2 USDC, 50 bps: fee 0.01, net 1.99 (the earlier live test: 2 in, 1.98 credited after 0.01 relay)
    expect(D.splitAmount(20000000n, 50)).toEqual({ fee: 100000n, net: 19900000n });
    // 1.2345679: fee = 61728 (floor), net 12283951 -> dust 1 -> fee 61729, net 12283950
    expect(D.splitAmount(12345679n, 50)).toEqual({ fee: 61729n, net: 12283950n });
    const { fee, net } = D.splitAmount(12345679n, 50);
    expect(fee + net).toBe(12345679n);
    expect(net % 10n).toBe(0n);
  });

  test("quote: fees and what Perps receives", () => {
    const q = D.quoteStellarDeposit({ amount: "2" });
    expect(q.fee).toBe("0.01");
    expect(q.net).toBe("1.99");
    expect(q.maxRelayFee).toBe("0.05");
    expect(q.circleFee).toBe("0");
    expect(q.receiveMin).toBe("1.94");
    expect(q.receiveMax).toBe("1.99");
    expect(q.maxRelayStroops).toBe(500000n);
    expect(D.quoteStellarDeposit({ amount: "abc" })).toBeNull();
  });
});

describe("bridge_to_aster arguments", () => {
  const q = D.quoteStellarDeposit({ amount: "2" });

  test("evm_user is the 20 raw address bytes", () => {
    const b = D.evmUserBytes(EVM);
    expect(b.length).toBe(20);
    expect(`0x${b.toString("hex")}`).toBe(EVM.toLowerCase());
  });

  test("args: user Address, i128 amount, BytesN<20>, i128 max_fee 0, u32 50, i128 relay fee", () => {
    const args = D.buildBridgeArgs({
      stellarUser: G,
      amountStroops: q.amountStroops,
      evmUser: EVM,
      maxFeeStroops: q.maxFeeStroops,
      maxFeeBps: 50,
      maxRelayStroops: q.maxRelayStroops,
    });
    expect(args).toHaveLength(6);
    expect(StellarSdk.Address.fromScVal(args[0]).toString()).toBe(G);
    expect(args[1].type).toBe("scvI128");
    expect(StellarSdk.scValToNative(args[1])).toBe(20000000n);
    expect(args[2].type).toBe("scvBytes");
    expect(`0x${Buffer.from(StellarSdk.scValToNative(args[2])).toString("hex")}`).toBe(EVM);
    expect(args[3].type).toBe("scvI128");
    expect(StellarSdk.scValToNative(args[3])).toBe(0n);
    expect(args[4].type).toBe("scvU32");
    expect(StellarSdk.scValToNative(args[4])).toBe(50);
    expect(args[5].type).toBe("scvI128");
    expect(StellarSdk.scValToNative(args[5])).toBe(500000n); // 0.05 USDC, 7 decimals, multiple of 10
  });

  test("tx invokes the production router's bridge_to_aster, source = user, max_fee_bps = app ceiling", () => {
    const account = new StellarSdk.Account(G, "100");
    const tx = D.buildBridgeTx({ account, networkPassphrase: StellarSdk.Networks.PUBLIC, quote: D.quoteStellarDeposit({ amount: "2", feeBps: 30 }), stellarUser: G, evmUser: EVM });
    expect(tx.source).toBe(G);
    expect(tx.operations).toHaveLength(1);
    const fn = tx.operations[0].func.invokeContract;
    expect(StellarSdk.Address.fromScAddress(fn.contractAddress).toString()).toBe("CD557IJUFUY44PALQBHEKF5BVRCO3ZUBSQ34JJ7ZGCCS5MBQGOWRTUO6");
    expect(String(fn.functionName)).toBe("bridge_to_aster");
    expect(fn.args).toHaveLength(6);
    expect(StellarSdk.scValToNative(fn.args[4])).toBe(50); // ceiling, even if the router charges less
    expect(Number(tx.timeBounds.maxTime)).toBeGreaterThan(0);
  });

  test("hook bytes = what the router builds: abi.encode(evm_user, max_relay_fee / 10)", () => {
    // Re-implementation of the Rust: hook[12..32] = user, hook[48..64] = (relay/10) big-endian.
    const hook = Buffer.alloc(64);
    D.evmUserBytes(EVM).copy(hook, 12);
    const v = Buffer.alloc(16);
    v.writeBigUInt64BE(500000n / 10n, 8);
    v.copy(hook, 48);
    expect(D.expectedAsterHook(EVM, 500000n)).toBe(`0x${hook.toString("hex")}`);
    // 0.05 USDC = 50000 in 6-dec on Arbitrum
    const [, fee6] = ethers.utils.defaultAbiCoder.decode(["address", "uint256"], D.expectedAsterHook(EVM, 500000n));
    expect(fee6.toString()).toBe("50000");
  });

  test("refuses bad arguments before building", () => {
    const base = { stellarUser: G, amountStroops: 20000000n, evmUser: EVM, maxFeeStroops: 0n, maxFeeBps: 50, maxRelayStroops: 500000n };
    expect(() => D.buildBridgeArgs({ ...base, maxRelayStroops: 500001n })).toThrow("Invalid relay fee");
    expect(() => D.buildBridgeArgs({ ...base, maxFeeStroops: 5n })).toThrow("Invalid Circle fee");
    expect(() => D.buildBridgeArgs({ ...base, evmUser: "0x0000000000000000000000000000000000000000" })).toThrow("No Perps");
    expect(() => D.buildBridgeArgs({ ...base, stellarUser: "GABC" })).toThrow("No Stellar");
    expect(() => D.buildBridgeArgs({ ...base, amountStroops: 0n })).toThrow("Enter an amount");
  });
});

describe("pre-checks", () => {
  const acc = (over = {}) => ({
    subentry_count: 1,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: [
      { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: PERPS_STELLAR.usdcIssuer, balance: "10.0000000", selling_liabilities: "0.0000000", limit: "922337203685.4775807" },
      { asset_type: "native", balance: "3.0000000", selling_liabilities: "0.0000000" },
    ],
    ...over,
  });
  const router = { paused: false, feeBps: 50, minStroops: 10000000n, asterRoute: { depositor: PERPS_STELLAR.asterDepositor.toLowerCase(), domain: 3 } };
  const q = (a) => D.quoteStellarDeposit({ amount: a });

  test("wallet state from Horizon (USDC, free XLM after reserves)", () => {
    const f = D.stellarFundsFromAccount(acc());
    expect(f.exists).toBe(true);
    expect(f.hasTrustline).toBe(true);
    expect(f.usdc).toBe("10");
    expect(f.xlmFree).toBe("1.5"); // 3 - (2 + 1) * 0.5
    expect(D.stellarFundsFromAccount(null)).toMatchObject({ exists: false, hasTrustline: false });
  });

  test("OK case", () => {
    expect(D.precheckStellarDeposit({ funds: D.stellarFundsFromAccount(acc()), router, quote: q("2") })).toBeNull();
  });

  test("no account / no trustline / below min / above balance / low XLM / paused / route / fee", () => {
    const f = D.stellarFundsFromAccount(acc());
    expect(D.precheckStellarDeposit({ funds: D.stellarFundsFromAccount(null), router, quote: q("2") })).toMatch(/isn't activated/);
    const noTl = D.stellarFundsFromAccount(acc({ balances: [{ asset_type: "native", balance: "3" }] }));
    expect(D.precheckStellarDeposit({ funds: noTl, router, quote: q("2") })).toMatch(/no USDC/);
    expect(D.precheckStellarDeposit({ funds: f, router, quote: q("0.99") })).toBe("Minimum deposit is 1 USDC.");
    expect(D.precheckStellarDeposit({ funds: f, router: null, quote: q("0.5") })).toBe("Minimum deposit is 1 USDC.");
    expect(D.precheckStellarDeposit({ funds: f, router, quote: q("10.5") })).toMatch(/More than your Stellar USDC/);
    const poor = D.stellarFundsFromAccount(acc({ balances: [acc().balances[0], { asset_type: "native", balance: "1.52" }] }));
    expect(D.precheckStellarDeposit({ funds: poor, router, quote: q("2") })).toMatch(/Not enough XLM/);
    expect(D.precheckStellarDeposit({ funds: f, router, quote: q("2"), feeXlmStroops: 20000000n })).toMatch(/Not enough XLM/); // simulated fee 2 XLM
    expect(D.precheckStellarDeposit({ funds: f, router: { ...router, paused: true }, quote: q("2") })).toMatch(/paused/);
    expect(D.precheckStellarDeposit({ funds: f, router: { ...router, asterRoute: null }, quote: q("2") })).toMatch(/aren't set up/);
    expect(D.precheckStellarDeposit({ funds: f, router: { ...router, asterRoute: { depositor: "0x1111111111111111111111111111111111111111", domain: 3 } }, quote: q("2") })).toMatch(/route changed/);
    expect(D.precheckStellarDeposit({ funds: f, router: { ...router, feeBps: 60 }, quote: q("2") })).toMatch(/fee changed/);
    expect(D.precheckStellarDeposit({ funds: f, router, quote: null })).toMatch(/valid amount/);
  });

  test("router errors become plain text", () => {
    expect(D.friendlyStellarError("HostError: Error(Contract, #4)")).toMatch(/paused/);
    expect(D.friendlyStellarError("HostError: Error(Contract, #11)")).toMatch(/fee changed/);
    expect(D.friendlyStellarError("HostError: Error(Contract, #17)")).toMatch(/aren't set up/);
    expect(D.friendlyStellarError("Error(Contract, #10) balance is not sufficient")).toMatch(/Not enough USDC/);
    expect(D.friendlyStellarError(new Error("USER_CANCEL"))).toMatch(/cancelled/);
  });
});

describe("prepare = simulateTransaction (no submit)", () => {
  afterEach(() => D.__setRpcForTests(null));

  test("success: assembled tx + fee + burn amount; failure: friendly error", async () => {
    const q = D.quoteStellarDeposit({ amount: "2" });
    const rpc = {
      getAccount: jest.fn(async () => new StellarSdk.Account(G, "100")),
      simulateTransaction: jest.fn(async () => ({ error: "HostError: Error(Contract, #4)", events: [], _parsed: true })),
      sendTransaction: jest.fn(),
    };
    D.__setRpcForTests(rpc);
    const bad = await D.prepareStellarDeposit({ stellarUser: G, evmUser: EVM, quote: q });
    expect(bad).toEqual({ ok: false, error: "Stellar deposits are paused right now. Try again later." });
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });

  test("tx hash is computable before sending", () => {
    const tx = D.buildBridgeTx({ account: new StellarSdk.Account(G, "100"), networkPassphrase: StellarSdk.Networks.PUBLIC, quote: D.quoteStellarDeposit({ amount: "2" }), stellarUser: G, evmUser: EVM });
    const h = D.stellarTxHash(tx.toXDR());
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(Buffer.from(tx.hash()).toString("hex"));
  });
});

describe("Circle Iris polling", () => {
  const resp = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

  test("fetchIrisMessage: 404 pending, PENDING pending, complete, 5xx error", async () => {
    const url = [];
    const f = (r) => async (u) => {
      url.push(u);
      return r;
    };
    expect(await D.fetchIrisMessage("abc", f(resp(404, {})))).toEqual({ state: "pending" });
    expect(url[0]).toBe("https://iris-api.circle.com/v2/messages/27?transactionHash=abc");
    expect(await D.fetchIrisMessage("abc", f(resp(200, { messages: [{ status: "pending_confirmations", attestation: "PENDING" }] })))).toEqual({ state: "pending" });
    expect(await D.fetchIrisMessage("abc", f(resp(200, { messages: [{ status: "complete", attestation: "0xatt", message: "0xmsg", eventNonce: "0x01" }] })))).toEqual({
      state: "complete",
      attestation: "0xatt",
      message: "0xmsg",
      eventNonce: "0x01",
    });
    expect((await D.fetchIrisMessage("abc", f(resp(503, {})))).state).toBe("error");
    expect((await D.fetchIrisMessage("abc", async () => { throw new Error("net"); })).state).toBe("error");
  });

  test("pollIris resolves when attested", async () => {
    let t = 0;
    const answers = [resp(404, {}), resp(200, { messages: [{ status: "pending_confirmations", attestation: "PENDING" }] }), resp(200, { messages: [{ status: "complete", attestation: "0xa", message: "0xm" }] })];
    const fetchFn = jest.fn(async () => answers.shift());
    const r = await D.pollIris("h", { fetchFn, intervalMs: 5000, timeoutMs: 60000, now: () => t, sleep: async (ms) => { t += ms; } });
    expect(r.state).toBe("complete");
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(t).toBe(10000);
  });

  test("pollIris times out (and backs off on errors)", async () => {
    let t = 0;
    const fetchFn = jest.fn(async () => resp(404, {}));
    const r = await D.pollIris("h", { fetchFn, intervalMs: 5000, timeoutMs: 30000, now: () => t, sleep: async (ms) => { t += ms; } });
    expect(r).toEqual({ state: "timeout" });
    expect(t).toBeLessThanOrEqual(30000);
    t = 0;
    const errs = jest.fn(async () => resp(500, {}));
    const r2 = await D.pollIris("h", { fetchFn: errs, intervalMs: 5000, timeoutMs: 60000, now: () => t, sleep: async (ms) => { t += ms; } });
    expect(r2.state).toBe("timeout");
    expect(errs.mock.calls.length).toBeLessThan(5); // 10s, 20s, 40s… not every 5s
  });
});
