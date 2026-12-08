import { IS_TESTNET } from "./networkScope";
import MainnetTokens from "../Dashboard/exchange/crypto-exchange-front-end-main/src/pages/stellar/Tokens.json";

const USDC_ICON =
  "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png";

export const STELLAR_XLM = {
  code: "XLM",
  issuer: null,
  contract: null,
  name: "Stellar Lumens",
  domain: "stellar.org",
  icon: "https://ultracapital.xyz/static/images/icons/yXLM.png",
  decimals: 7,
};

const MAINNET_USDC = {
  code: "USDC",
  issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  contract: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  name: "USD Coin",
  org: "Centre Consortium LLC dba Centre Consortium",
  domain: "centre.io",
  icon: USDC_ICON,
  decimals: 7,
};

export const TESTNET_CIRCLE_USDC = {
  code: "USDC",
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  contract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  name: "USD Coin (Circle)",
  domain: "centre.io",
  icon: USDC_ICON,
  decimals: 7,
};
export const TESTNET_BLEND_USDC = {
  code: "USDC",
  issuer: "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56",
  contract: "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU",
  name: "USD Coin (Blend)",
  domain: "blend.capital",
  icon: USDC_ICON,
  decimals: 7,
};

export const STELLAR_USDC = IS_TESTNET ? TESTNET_CIRCLE_USDC : MAINNET_USDC;
export const STELLAR_USDC_ISSUER = STELLAR_USDC.issuer;
export const TESTNET_FUND_TRUSTLINES = [TESTNET_CIRCLE_USDC, TESTNET_BLEND_USDC];
const isContractId = (v) => typeof v === "string" && v.length === 56 && v.startsWith("C");
export const isSameStellarAsset = (a, b) => {
  if (!a || !b) return false;
  if (isContractId(a.contract) && isContractId(b.contract)) return a.contract === b.contract;
  return a.code === b.code && (a.issuer || null) === (b.issuer || null);
};

export const AMM_TOKENS = IS_TESTNET
  ? [STELLAR_XLM, TESTNET_CIRCLE_USDC, TESTNET_BLEND_USDC]
  : MainnetTokens.assets || [];

const MAINNET_BTC = {
  code: "BTC",
  issuer: "GDPJALI4AZKUU2W426U5WKMAT6CN3AJRPIIRYR2YM54TL2GDWO5O2MZM",
  contract: "CAO7DDJNGMOYQPRYDY5JVZ5YEK4UQBSMGLAEWRCUOTRMDSBMGWSAATDZ",
  name: "BTC",
  org: "Ultra Capital LLC dba Ultra Capital",
  domain: "ultracapital.xyz",
  icon: "https://stellar.myfilebase.com/ipfs/QmUjsGiNcUFTbiKoMZyBtgkSwfndBXSbRKFpGrYKvHC1fX",
  decimals: 7,
};
export const AMM_DEFAULT_FROM = STELLAR_USDC;
export const AMM_DEFAULT_TO = IS_TESTNET ? STELLAR_XLM : MAINNET_BTC;
export const HORIZON_URL = IS_TESTNET ? "https://horizon-testnet.stellar.org" : "https://horizon.stellar.org";
const XLM_REF = { code: "XLM", issuer: null };
const USDC_REF = { code: "USDC", issuer: STELLAR_USDC_ISSUER };
export const TESTNET_ORDER_BOOK_PAIRS = [
  { base: XLM_REF, counter: USDC_REF, displayName: "XLM/USDC" },
  { base: USDC_REF, counter: XLM_REF, displayName: "USDC/XLM" },
];
export const TESTNET_TRADE_HISTORY_PAIRS = [{ assetA: { code: "XLM", issuer: "" }, assetB: USDC_REF }];
export const TESTNET_CHART_URL =
  `${HORIZON_URL}/trade_aggregations?base_asset_type=native&counter_asset_type=credit_alphanum4` +
  `&counter_asset_code=USDC&counter_asset_issuer=${STELLAR_USDC_ISSUER}` +
  `&start_time=1722320811000&resolution=60000&offset=0&limit=30&order=desc`;
