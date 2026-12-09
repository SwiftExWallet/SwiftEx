// RWA loading: every load ends (data / error with retry), RPC fallback, the hand-made Multicall3
// encoder/decoder matches ethers, failed price requests aren't cached, xStocks fetch times out.
const { ethers } = require("ethers");

jest.mock("../../utilities/TokenUtils", () => ({
  CHAINS: {
    BNB: { rpcUrl: "https://rpc-one.example", backupRPCUrls: ["https://rpc-two.example"] },
    ETH: { rpcUrl: "https://eth-one.example", backupRPCUrls: [] },
  },
}));

const { startLoad, LOAD_TIMEOUT_MS } = require("../utils/loader");
const { withRpc, evmBalances, encodeBalanceCalls, decodeAggregate3 } = require("../api/balances");
const { MULTICALL3 } = require("../config");

const MC = new ethers.utils.Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);
const ERC20 = new ethers.utils.Interface(["function balanceOf(address) view returns (uint256)"]);
const addr = (i) => ethers.utils.getAddress(`0x${(i + 1).toString(16).padStart(40, "a")}`);
const WALLET = "0x6ad7000000000000000000000000000000004ea0";

const flush = async (n = 20) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve(); // eslint-disable-line no-await-in-loop
};

describe("startLoad", () => {
  afterEach(() => jest.useRealTimers());

  it("success -> onData once, no onError", async () => {
    const onData = jest.fn();
    const onError = jest.fn();
    startLoad(() => Promise.resolve(42), { onData, onError });
    await flush();
    expect(onData).toHaveBeenCalledWith(42);
    expect(onError).not.toHaveBeenCalled();
  });

  it("a request that never answers -> error after the timeout; Retry loads again", async () => {
    jest.useFakeTimers();
    const onData = jest.fn();
    const onError = jest.fn();
    startLoad(() => new Promise(() => {}), { onData, onError });
    await flush();
    jest.advanceTimersByTime(LOAD_TIMEOUT_MS - 1);
    await flush();
    expect(onError).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toBe("timeout");
    // Retry = a new load
    startLoad(() => Promise.resolve("ok"), { onData, onError });
    await flush();
    expect(onData).toHaveBeenCalledWith("ok");
  });

  it("a load that throws -> onError", async () => {
    const onError = jest.fn();
    startLoad(() => {
      throw new Error("boom");
    }, { onError });
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("cancelled (screen left) mid-load -> no callbacks at all", async () => {
    let finish;
    const onData = jest.fn();
    const onError = jest.fn();
    const cancel = startLoad(() => new Promise((r) => (finish = r)), { onData, onError });
    await flush(); // the load is running
    cancel(); // screen left
    finish("late");
    await flush();
    expect(onData).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("cancelled before a timeout -> no error either", async () => {
    jest.useFakeTimers();
    const onError = jest.fn();
    const cancel = startLoad(() => new Promise(() => {}), { onError, timeoutMs: 100 });
    cancel();
    jest.advanceTimersByTime(200);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("withRpc fallback", () => {
  it("RPC 1 fails -> RPC 2 answers", async () => {
    const seen = [];
    const r = await withRpc("BSC", async (p) => {
      seen.push(p.connection.url);
      if (p.connection.url === "https://rpc-one.example") throw new Error("down");
      return "from two";
    });
    expect(r).toBe("from two");
    expect(seen).toEqual(["https://rpc-one.example", "https://rpc-two.example"]);
  });

  it("all RPCs fail -> throws (the screen shows an error, not a spinner)", async () => {
    await expect(withRpc("ETH", async () => Promise.reject(new Error("nope")))).rejects.toThrow("nope");
  });
});

describe("Multicall3 balanceOf encoding (hand-made, same bytes as ethers)", () => {
  it.each([1, 3, 200])("encodes %i calls exactly like ethers", (n) => {
    const tokens = Array.from({ length: n }, (_, i) => addr(i));
    const calls = tokens.map((t) => ({ target: t, allowFailure: true, callData: ERC20.encodeFunctionData("balanceOf", [WALLET]) }));
    expect(encodeBalanceCalls(tokens, WALLET)).toBe(MC.encodeFunctionData("aggregate3", [calls]));
  });

  it("decodes success / failure / empty / odd-length results like ethers", () => {
    const results = [
      { success: true, returnData: ethers.utils.defaultAbiCoder.encode(["uint256"], ["752909947825"]) },
      { success: false, returnData: "0x" },
      { success: true, returnData: "0x" },
      { success: true, returnData: "0x1234" },
      { success: true, returnData: ethers.utils.defaultAbiCoder.encode(["uint256", "uint256"], [1, 2]) },
    ];
    const hex = MC.encodeFunctionResult("aggregate3", [results]);
    const mine = decodeAggregate3(hex);
    const theirs = MC.decodeFunctionResult("aggregate3", hex)[0].map((r) => ({ success: r.success, returnData: r.returnData }));
    expect(mine).toEqual(theirs);
  });

  it("evmBalances: bad answer from RPC 1 -> RPC 2, non-zero balances only", async () => {
    const assets = [
      { id: "A-BSC", address: addr(1) },
      { id: "B-BSC", address: addr(2) },
    ];
    const good = MC.encodeFunctionResult("aggregate3", [
      [
        { success: true, returnData: ethers.utils.defaultAbiCoder.encode(["uint256"], ["5500000000000000"]) },
        { success: true, returnData: ethers.utils.defaultAbiCoder.encode(["uint256"], [0]) },
      ],
    ]);
    const spy = jest.spyOn(ethers.providers.StaticJsonRpcProvider.prototype, "call").mockImplementation(function call(tx) {
      expect(tx.to).toBe(MULTICALL3);
      return Promise.resolve(this.connection.url === "https://rpc-one.example" ? "0x" : good);
    });
    try {
      await expect(evmBalances("BSC", WALLET, assets)).resolves.toEqual({ "A-BSC": "5500000000000000" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("prices: a failed request is not cached", () => {
  afterEach(() => {
    delete global.fetch;
  });

  it("network error -> no price cached -> the next load asks again; old value kept", async () => {
    const { loadPrices, getCachedPrice, __test } = require("../api/prices");
    __test.reset();
    const key = "ethereum:0xabc";
    const ok = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    global.fetch = jest.fn((url) => (url.includes("/prices/current/") ? ok({ coins: { [key]: { price: 350.47 } } }) : ok({ coins: { [key]: 0.06 } })));
    await loadPrices([key]);
    expect(getCachedPrice(key).price).toBe(350.47);

    __test.reset();
    global.fetch = jest.fn(() => Promise.reject(new Error("offline")));
    await loadPrices([key]);
    expect(getCachedPrice(key)).toBeNull(); // -> RwaAsset shows "Couldn't load the price. Retry"

    global.fetch = jest.fn((url) => (url.includes("/prices/current/") ? ok({ coins: { [key]: { price: 351 } } }) : ok({ coins: {} })));
    await loadPrices([key]); // Retry
    expect(getCachedPrice(key).price).toBe(351);
  });
});

describe("xStocks status fetch has a timeout", () => {
  afterEach(() => {
    jest.useRealTimers();
    delete global.fetch;
  });

  it("a hung request is aborted, so loadXStatuses resolves", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (url, opts) =>
        new Promise((resolve, reject) => {
          opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    const { loadXStatuses, getCachedXStatus } = require("../api/xstocksStatus");
    let done = false;
    loadXStatuses(["AAPLx"]).then(() => (done = true));
    jest.advanceTimersByTime(10000);
    await flush();
    expect(done).toBe(true);
    expect(getCachedXStatus("AAPLx")).toBeNull();
  });
});
