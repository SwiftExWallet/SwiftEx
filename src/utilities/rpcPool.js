import { ethers } from 'ethers';
import { hedgedOrNull, rpcUrlsFor } from './hedgedRpc';

// Round-robin over a chain's primary RPC plus its backupRPCUrls (CHAINS[x].backupRPCUrls).
// Each call starts on the next endpoint in turn and falls through to the others on error,
// so one endpoint that refuses a method (e.g. 403 on eth_getTransactionReceipt) or is down
// doesn't fail the whole operation.

const cursors = {};
const providerCache = {};

export { rpcUrlsFor };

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

  const hedged = hedgedOrNull(chain);

  /**
   * Run fn(provider) on the next endpoint in turn; on error try the rest.
   * isFinal(err) => true stops early for errors no other endpoint would fix.
   */
  const call = async (fn, { isFinal } = {}) => {
    if (hedged) return fn(hedged);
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
