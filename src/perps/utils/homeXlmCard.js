// Home "Trade XLM Perps" card: pure helpers (visibility + subtitle), unit tested.
import { formatPrice, formatPercent } from "./format";

export const XLM_PERP_SYMBOL = "XLMUSDT";
// Oldest cached price the card still shows. Aster's live ticker stream only sends markets that
// changed, and the Perps screens stop listening when they lose focus, so a few minutes is normal.
export const XLM_CARD_PRICE_MAX_AGE_MS = 5 * 60 * 1000;
export const XLM_CARD_FALLBACK_SUBTITLE = "Long or short Stellar (XLM) with leverage";

// `markets`: the cached Aster market rules ({ SYMBOL: meta }) or a saved market list (array).
export const hasMarket = (markets, symbol = XLM_PERP_SYMBOL) => {
  if (!markets) return false;
  if (Array.isArray(markets)) return markets.some((m) => !!m && m.symbol === symbol);
  return !!markets[symbol];
};

// Shown only when Perps is switched on, allowed for this user (country), and XLMUSDT is in
// Aster's exchangeInfo for the current network (mainnet or testnet).
export const xlmCardVisible = ({ perpsEnabled, perpsVisible, markets }) =>
  !!perpsEnabled && !!perpsVisible && hasMarket(markets);

// "XLM $0.24310 · +2.31% 24h" from a fresh cached ticker, else the plain fallback.
export const xlmCardSubtitle = (ticker, tickSize) => {
  const price = Number(ticker && ticker.lastPrice);
  if (!ticker || !Number.isFinite(price) || price <= 0) return XLM_CARD_FALLBACK_SUBTITLE;
  const pct = Number(ticker.priceChangePercent);
  const change = Number.isFinite(pct) ? ` · ${formatPercent(pct)} 24h` : "";
  return `XLM $${formatPrice(price, tickSize)}${change}`;
};
