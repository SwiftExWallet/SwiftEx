import { ethers } from 'ethers';
import { HedgedJsonRpcProvider } from './HedgedJsonRpcProvider';
import { HEDGED_RPC_ENABLED, backendChainFor } from './config';

export { HEDGED_RPC_ENABLED } from './config';
export { HedgedJsonRpcProvider } from './HedgedJsonRpcProvider';
export { isReadMethod } from './hedge';

export const rpcUrlsFor = (chain) => {
  const backups = Array.isArray(chain?.backupRPCUrls) ? chain.backupRPCUrls : [];
  return [...new Set([chain?.rpcUrl, ...backups].filter((u) => typeof u === 'string' && u.trim()))];
};

const cache = new Map();

const isHedgeable = (chainConfig) =>
  HEDGED_RPC_ENABLED && !!chainConfig && !!backendChainFor(chainConfig) && rpcUrlsFor(chainConfig).length > 0;

export const getHedgedProvider = (chainConfig, overrides = {}) => {
  const urls = overrides.urls ?? rpcUrlsFor(chainConfig);
  const chainId = Number(overrides.chainId ?? chainConfig?.chainId);
  const backendChain = overrides.backendChain ?? backendChainFor(chainConfig);
  const key = `${HEDGED_RPC_ENABLED}|${chainId}|${backendChain}|${urls.join('|')}`;
  let provider = cache.get(key);
  if (!provider) {
    provider = new HedgedJsonRpcProvider({ urls, chainId, backendChain });
    cache.set(key, provider);
  }
  return provider;
};

export const providerForChain = (chainConfig, url = chainConfig?.rpcUrl) => {
  if (isHedgeable(chainConfig)) return getHedgedProvider(chainConfig);
  return new ethers.providers.JsonRpcProvider(url);
};

export const hedgedOrNull = (chainConfig) => (isHedgeable(chainConfig) ? getHedgedProvider(chainConfig) : null);
