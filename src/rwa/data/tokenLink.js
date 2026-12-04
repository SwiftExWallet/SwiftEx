// Wallet home token -> RWA asset page. A tapped wallet token that is a listed RWA asset (same chain
// + contract address, case-insensitive) opens the RWA page (with a real chart) instead of Asset_info,
// through the same entry checks as the RWA section: region gate, then the one-time attestation
// sheet on RwaHome when it hasn't been accepted yet.
import { RWA_ENABLED } from "../config";
import { RWA_ASSETS } from "./assets";
import { groupByKey, groupKey } from "./groups";
import { isAssetAllowed } from "../regions";
import { readCountry } from "../useRwaAvailability";
import { hasAttested } from "../storage/attestation";

// Wallet portfolio chain codes -> RWA chain keys (EVM only; Stellar RWA tokens have no contract).
const CHAIN_ALIASES = { ETH: "ETH", BSC: "BSC", BNB: "BSC" };

const indexes = new WeakMap(); // assets list -> Map("CHAIN:0xaddr" -> asset)
const indexFor = (assets) => {
  if (!indexes.has(assets)) {
    const m = new Map();
    (assets || []).forEach((a) => {
      if (a && a.address && CHAIN_ALIASES[a.chain]) m.set(`${a.chain}:${String(a.address).toLowerCase()}`, a);
    });
    indexes.set(assets, m);
  }
  return indexes.get(assets);
};

// The RWA asset for a wallet token ({ chain, contractAddress }) or null.
export const rwaAssetForToken = (token, { enabled = RWA_ENABLED, assets = RWA_ASSETS } = {}) => {
  if (!enabled || !token) return null;
  const chain = CHAIN_ALIASES[String(token.chain || "").toUpperCase()];
  const addr = String(token.contractAddress || token.address || "").toLowerCase();
  if (!chain || !/^0x[0-9a-f]{40}$/.test(addr)) return null;
  return indexFor(assets).get(`${chain}:${addr}`) || null;
};

// The RWA group (what RwaAsset shows, by `key`) for a wallet token, or null.
export const rwaGroupForToken = (token, opts = {}) => {
  const asset = rwaAssetForToken(token, opts);
  if (!asset) return null;
  const byKey = opts.groupByKey || groupByKey;
  return byKey(groupKey(asset)) || null;
};

// Where a tap on this wallet token should go, or null to keep the usual Asset_info.
//  - not an RWA token / RWA off / not allowed in the user's country -> null (unchanged behaviour)
//  - attestation accepted -> RwaAsset
//  - not yet -> RwaHome (shows its attestation sheet), which then opens the asset (openKey)
export const rwaRouteForToken = async (token, wallet, deps = {}) => {
  const asset = rwaAssetForToken(token, deps);
  if (!asset) return null;
  const group = rwaGroupForToken(token, deps);
  if (!group) return null;
  const country = await (deps.readCountry || readCountry)();
  if (!isAssetAllowed(asset, country)) return null;
  const attested = await (deps.hasAttested || hasAttested)(wallet);
  return attested ? { name: "RwaAsset", params: { key: group.key } } : { name: "RwaHome", params: { openKey: group.key } };
};
