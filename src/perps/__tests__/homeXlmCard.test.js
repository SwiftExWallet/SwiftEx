import {
  XLM_PERP_SYMBOL,
  XLM_CARD_FALLBACK_SUBTITLE,
  hasMarket,
  xlmCardVisible,
  xlmCardSubtitle,
} from "../utils/homeXlmCard";

const META = { BTCUSDT: { symbol: "BTCUSDT" }, XLMUSDT: { symbol: "XLMUSDT", tickSize: "0.00001" } };
const LIST = [{ symbol: "BTCUSDT" }, { symbol: "XLMUSDT" }];

describe("home XLM perp card: visibility", () => {
  it("targets the XLMUSDT market", () => {
    expect(XLM_PERP_SYMBOL).toBe("XLMUSDT");
  });

  it("finds the market in cached rules (object) or a saved list (array)", () => {
    expect(hasMarket(META)).toBe(true);
    expect(hasMarket(LIST)).toBe(true);
    expect(hasMarket({ BTCUSDT: {} })).toBe(false);
    expect(hasMarket([{ symbol: "BTCUSDT" }, null])).toBe(false);
    expect(hasMarket(null)).toBe(false);
    expect(hasMarket(undefined)).toBe(false);
    expect(hasMarket([])).toBe(false);
  });

  it("shows only with Perps on, allowed, and XLM listed", () => {
    expect(xlmCardVisible({ perpsEnabled: true, perpsVisible: true, markets: META })).toBe(true);
    expect(xlmCardVisible({ perpsEnabled: true, perpsVisible: true, markets: LIST })).toBe(true);
  });

  it("hides when the Perps switch is off", () => {
    expect(xlmCardVisible({ perpsEnabled: false, perpsVisible: true, markets: META })).toBe(false);
  });

  it("hides when Perps isn't allowed (blocked or unknown country)", () => {
    expect(xlmCardVisible({ perpsEnabled: true, perpsVisible: false, markets: META })).toBe(false);
  });

  it("hides when XLM isn't listed on this network (e.g. testnet) or nothing is loaded yet", () => {
    expect(xlmCardVisible({ perpsEnabled: true, perpsVisible: true, markets: { BTCUSDT: {} } })).toBe(false);
    expect(xlmCardVisible({ perpsEnabled: true, perpsVisible: true, markets: null })).toBe(false);
  });
});

describe("home XLM perp card: subtitle", () => {
  it("shows live price with the market tick size and the 24h change", () => {
    expect(xlmCardSubtitle({ lastPrice: 0.2431, priceChangePercent: 2.314 }, "0.00001")).toBe(
      "XLM $0.24310 · +2.31% 24h"
    );
    expect(xlmCardSubtitle({ lastPrice: "0.25", priceChangePercent: "-3.5" }, "0.0001")).toBe(
      "XLM $0.2500 · -3.50% 24h"
    );
  });

  it("uses automatic decimals when the tick size is unknown", () => {
    expect(xlmCardSubtitle({ lastPrice: 0.2431, priceChangePercent: 0 })).toBe("XLM $0.24310 · +0.00% 24h");
  });

  it("drops the change part if it's missing", () => {
    expect(xlmCardSubtitle({ lastPrice: 0.2431, priceChangePercent: "x" }, "0.00001")).toBe("XLM $0.24310");
  });

  it("falls back to a plain subtitle when no (fresh) price is loaded", () => {
    expect(xlmCardSubtitle(null)).toBe(XLM_CARD_FALLBACK_SUBTITLE);
    expect(xlmCardSubtitle(undefined, "0.00001")).toBe(XLM_CARD_FALLBACK_SUBTITLE);
    expect(xlmCardSubtitle({ lastPrice: NaN })).toBe(XLM_CARD_FALLBACK_SUBTITLE);
    expect(xlmCardSubtitle({ lastPrice: 0 })).toBe(XLM_CARD_FALLBACK_SUBTITLE);
    expect(XLM_CARD_FALLBACK_SUBTITLE).toBe("Long or short Stellar (XLM) with leverage");
  });
});

describe("home XLM perp card: cached price age", () => {
  const { cacheTicker, getCachedTicker } = require("../api/asterPublic");
  const { XLM_CARD_PRICE_MAX_AGE_MS } = require("../utils/homeXlmCard");

  it("keeps the 60s default for existing callers; the card accepts up to 5 min", () => {
    expect(XLM_CARD_PRICE_MAX_AGE_MS).toBe(5 * 60 * 1000);
    cacheTicker({ symbol: "XLMUSDT", lastPrice: "0.12", priceChangePercent: "1" }, Date.now() - 2 * 60 * 1000);
    expect(getCachedTicker("XLMUSDT")).toBeNull();
    expect(getCachedTicker("XLMUSDT", XLM_CARD_PRICE_MAX_AGE_MS)).toMatchObject({ lastPrice: 0.12 });
    cacheTicker({ symbol: "XLMUSDT", lastPrice: "0.13", priceChangePercent: "1" }, Date.now() - 6 * 60 * 1000);
    expect(getCachedTicker("XLMUSDT", XLM_CARD_PRICE_MAX_AGE_MS)).toBeNull();
    cacheTicker({ symbol: "XLMUSDT", lastPrice: "0.14", priceChangePercent: "1" });
    expect(getCachedTicker("XLMUSDT")).toMatchObject({ lastPrice: 0.14 });
  });
});
