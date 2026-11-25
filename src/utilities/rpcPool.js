import { ethers } from 'ethers';

const cursors = {};
const providerCache = {};

export const rpcUrlsFor = (chain) => {
  const backups = Array.isArray(chain?.backupRPCUrls) ? chain.backupRPCUrls : [];
  return [...new Set([chain?.rpcUrl, ...backups].filter((u) => typeof u === 'string' && u.trim()))];
};

export const createRpcPool = (chain, chainId) => {
  const urls = rpcUrlsFor(chain);
  if (!urls.length) throw new Error('No RPC configured for this chain.');
  const id = Number(chainId ?? chain?.chainId);
  const key = `${id}|${urls.join('|')}`;
  const providerFor = (url) => {
    const k = `${id}|${url}`;
    if (!providerCache[k]) {
      providerCache[k] = Number.isFinite(id)
        ? new ethers.providers.StaticJsonRpcProvider(url, id)
        : new ethers.providers.JsonRpcProvider(url);
    }
    return providerCache[k];
  };

  const call = async (fn, { isFinal } = {}) => {
    const start = (cursors[key] = ((cursors[key] ?? -1) + 1) % urls.length);
    let lastError;
    for (let i = 0; i < urls.length; i++) {
      try {
        return await fn(providerFor(urls[(start + i) % urls.length]));
      } catch (error) {
        lastError = error;
        if (isFinal?.(error)) throw error;
      }
    }
    throw lastError;
  };

  return { urls, call };
};
