// Wallet home token -> RWA asset page (rwa/data/tokenLink).
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => {}) },
}));

const { rwaGroupForToken, rwaAssetForToken, rwaRouteForToken } = require("../data/tokenLink");

const AAPLON_ETH = "0x14c3abf95cb9c93a8b82c1cdcb76d72cb87b2d4c";
const AAPLON_BSC = "0x390a684ef9cade28a7ad0dfa61ab1eb3842618c4";
const AAPLX = "0x9d275685dc284c8eb1c79f6aba7a63dc75ec890a";
const BSC_USDT = "0x55d398326f99059fF775485246999027B3197955";

describe("rwaGroupForToken", () => {
  test("ETH and BSC tokens match their RWA group", () => {
    expect(rwaGroupForToken({ chain: "ETH", contractAddress: AAPLON_ETH }).key).toBe("ondo|AAPLon");
    expect(rwaGroupForToken({ chain: "BSC", contractAddress: AAPLON_BSC }).key).toBe("ondo|AAPLon");
    expect(rwaGroupForToken({ chain: "BSC", contractAddress: AAPLX }).key).toBe("xstocks|AAPLx");
  });

  test("address and chain case don't matter; BNB is BSC", () => {
    expect(rwaGroupForToken({ chain: "bsc", contractAddress: AAPLON_BSC.toUpperCase().replace("0X", "0x") }).key).toBe("ondo|AAPLon");
    expect(rwaGroupForToken({ chain: "BNB", contractAddress: AAPLON_BSC }).key).toBe("ondo|AAPLon");
  });

  test("the chain must match too", () => {
    expect(rwaGroupForToken({ chain: "ETH", contractAddress: AAPLON_BSC })).toBeNull();
    expect(rwaGroupForToken({ chain: "ARB", contractAddress: AAPLON_ETH })).toBeNull();
  });

  test("non-RWA tokens, natives, Stellar and junk -> null", () => {
    expect(rwaGroupForToken({ chain: "BSC", contractAddress: BSC_USDT })).toBeNull();
    expect(rwaGroupForToken({ chain: "ETH", contractAddress: "Native" })).toBeNull();
    expect(rwaGroupForToken({ chain: "Stellar", contractAddress: "USDY:GABC" })).toBeNull();
    expect(rwaGroupForToken(null)).toBeNull();
    expect(rwaGroupForToken({})).toBeNull();
  });

  test("RWA disabled -> null", () => {
    expect(rwaGroupForToken({ chain: "BSC", contractAddress: AAPLON_BSC }, { enabled: false })).toBeNull();
    expect(rwaAssetForToken({ chain: "BSC", contractAddress: AAPLON_BSC }, { enabled: false })).toBeNull();
  });
});

describe("rwaRouteForToken (entry checks)", () => {
  const token = { chain: "BSC", contractAddress: AAPLON_BSC, symbol: "AAPLon" };
  const wallet = "0x48c2000000000000000000000000000000000000";

  test("allowed + attested -> RWA asset page", async () => {
    const r = await rwaRouteForToken(token, wallet, { readCountry: async () => "IN", hasAttested: async () => true });
    expect(r).toEqual({ name: "RwaAsset", params: { key: "ondo|AAPLon" } });
  });

  test("allowed, not attested -> RwaHome (its attestation sheet), then the asset", async () => {
    const hasAttested = jest.fn(async () => false);
    const r = await rwaRouteForToken(token, wallet, { readCountry: async () => "IN", hasAttested });
    expect(r).toEqual({ name: "RwaHome", params: { openKey: "ondo|AAPLon" } });
    expect(hasAttested).toHaveBeenCalledWith(wallet);
  });

  test("blocked or unknown country -> null (Asset_info as before)", async () => {
    expect(await rwaRouteForToken(token, wallet, { readCountry: async () => "US", hasAttested: async () => true })).toBeNull();
    expect(await rwaRouteForToken(token, wallet, { readCountry: async () => "", hasAttested: async () => true })).toBeNull();
  });

  test("non-RWA token or RWA off -> null without reading anything", async () => {
    const readCountry = jest.fn(async () => "IN");
    expect(await rwaRouteForToken({ chain: "BSC", contractAddress: BSC_USDT }, wallet, { readCountry })).toBeNull();
    expect(await rwaRouteForToken(token, wallet, { enabled: false, readCountry })).toBeNull();
    expect(readCountry).not.toHaveBeenCalled();
  });
});
