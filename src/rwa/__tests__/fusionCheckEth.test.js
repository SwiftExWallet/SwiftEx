// RWA Fusion order check on Ethereum: a real captured order (AAPLx buy, 50 USDC; never signed or
// submitted) pays 1inch's Ethereum settlement 0x3997…678e. It passes; tampered variants are refused.
const fx = require("./fixtures/fusionOrderEth.json");
const bsc = require("./fixtures/fusionOrderBsc.json");
const { verifyRwaFusionOrder, typedOrderHash, ONEINCH_SETTLEMENT } = require("../orders/fusionCheck");

const ETH_SETTLEMENT = "0x399740157391a9f1bf4e9921a8834f9bc8f2678e";
const OLD = "0x2ad5004c60e16e54d5007c80ce329adde5b51ef5";
const NOW = fx.capturedAtMs;
const clone = (o) => JSON.parse(JSON.stringify(o));
const opts = (over = {}) => ({ wallet: fx.wallet, chainId: 1, extension: fx.extension, orderHash: fx.orderHash, minTakingAmount: fx.minReceived, now: NOW, ...over });

describe("real captured Ethereum order (AAPLx buy)", () => {
  test("allow-list: chain 1 is the Ethereum settlement only; BNB unchanged", () => {
    expect(ONEINCH_SETTLEMENT[1]).toEqual([ETH_SETTLEMENT]);
    expect(ONEINCH_SETTLEMENT[56]).toEqual([OLD]);
  });
  test("fixture is the real order: hash matches, receiver is the Ethereum settlement", () => {
    expect(fx.typedData.domain.chainId).toBe(1);
    expect(fx.typedData.message.receiver.toLowerCase()).toBe(ETH_SETTLEMENT);
    expect(typedOrderHash(fx.typedData)).toBe(fx.orderHash);
  });
  test("passes: settlement receiver, final receiver = wallet", () => {
    const r = verifyRwaFusionOrder(fx.typedData, opts());
    expect(r.receiverRule).toBe("settlement");
    expect(r.finalReceiver).toBe(fx.wallet.toLowerCase());
    expect(r.decoded.settlement).toBe(ETH_SETTLEMENT);
    expect(r.decoded.customReceiver).toBeNull();
    expect(Number(r.feeBps1e5)).toBeLessThanOrEqual(2000);
  });
});

describe("refused", () => {
  test("same order on BNB Chain (Ethereum settlement not allowed there)", () => {
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ chainId: 56 }))).toThrow(/another chain/);
    const td = clone(fx.typedData);
    td.domain.chainId = 56;
    expect(() => verifyRwaFusionOrder(td, opts({ chainId: 56, orderHash: typedOrderHash(td) }))).toThrow(/unknown contract/);
  });
  test("a BNB-style order paying 0x2ad5…1ef5 on Ethereum", () => {
    const td = clone(bsc.typedData);
    td.domain.chainId = 1;
    expect(() =>
      verifyRwaFusionOrder(td, { wallet: bsc.wallet, chainId: 1, extension: bsc.extension, orderHash: typedOrderHash(td), minTakingAmount: bsc.minReceived, now: bsc.capturedAtMs })
    ).toThrow(/unknown contract/);
  });
  test("receiver swapped to another contract", () => {
    const td = clone(fx.typedData);
    td.message.receiver = "0x000000000000000000000000000000000000dead";
    expect(() => verifyRwaFusionOrder(td, opts({ orderHash: typedOrderHash(td) }))).toThrow(/unknown contract/);
  });
  test("another wallet", () => {
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ wallet: "0x000000000000000000000000000000000000beef" }))).toThrow(/maker is not your wallet/);
  });
  test("higher minimum than the order gives", () => {
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ minTakingAmount: (BigInt(fx.minReceived) * 2n).toString() }))).toThrow(/less than the minimum/);
  });
  test("missing or changed extension", () => {
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ extension: "0x" }))).toThrow(/extension/);
    const bad = fx.extension.slice(0, -2) + (fx.extension.endsWith("00") ? "01" : "00");
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ extension: bad }))).toThrow(/bound to the signed order/);
  });
  test("order hash from the backend doesn't match", () => {
    expect(() => verifyRwaFusionOrder(fx.typedData, opts({ orderHash: "0x" + "11".repeat(32) }))).toThrow(/hash/);
  });
});
