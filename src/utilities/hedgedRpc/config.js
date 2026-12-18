export const HEDGED_RPC_ENABLED = true;

export const HEDGE_BACKEND_DELAY_MS = 1500;

export const BACKEND_RPC_TIMEOUT_MS = 10000;

export const BACKEND_CHAIN = Object.freeze({
  ETH: 'eth',
  BSC: 'bsc',
  BNB: 'bsc',
  POL: 'pol',
  MATIC: 'pol',
  ARB: 'arb',
  ARBITRUM: 'arb',
  OPT: 'opt',
  OP: 'opt',
  OPTIMISM: 'opt',
  BASE: 'base',
  BAS: 'base',
  AVAX: 'avax',
  AVA: 'avax',
  AVALANCHE: 'avax',
});

export const backendChainFor = (chainConfig) => {
  for (const key of [chainConfig?.symbol, chainConfig?.subName, chainConfig?.nativeChainKey]) {
    const hit = typeof key === 'string' ? BACKEND_CHAIN[key.toUpperCase()] : undefined;
    if (hit) return hit;
  }
  return null;
};
