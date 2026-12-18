import { ethers } from 'ethers';
import { HEDGED_RPC_ENABLED, HEDGE_BACKEND_DELAY_MS } from './config';
import { hedgedRace, isFinalRpcError, isReadMethod, isTransportError } from './hedge';
import { backendRpcSend } from './backendRpc';

export class HedgedJsonRpcProvider extends ethers.providers.StaticJsonRpcProvider {
  constructor({ urls, chainId, backendChain = null, enabled = HEDGED_RPC_ENABLED, delayMs = HEDGE_BACKEND_DELAY_MS }) {
    if (!Array.isArray(urls) || !urls.length) throw new Error('No RPC configured for this chain.');
    const id = Number(chainId);
    const network = Number.isFinite(id) && id > 0 ? id : undefined;
    super(urls[0], network);
    this._hedge = {
      urls,
      chainId: network ?? null,
      backendChain,
      enabled,
      delayMs,
      others: urls.slice(1).map((url) => new ethers.providers.StaticJsonRpcProvider(url, network)),
    };
  }

  _primarySend(method, params) {
    return super.send(method, params);
  }

  send(method, params) {
    const h = this._hedge;
    if (!h.enabled) return super.send(method, params);
    if (isReadMethod(method)) return this._hedgedRead(method, params);
    return this._sequentialSend(method, params);
  }

  _hedgedRead(method, params) {
    const h = this._hedge;
    const legs = [() => this._primarySend(method, params)];
    if (h.others[0]) legs.push(() => h.others[0].send(method, params));
    const fallback =
      h.backendChain && h.chainId
        ? () => backendRpcSend({ chain: h.backendChain, chainId: h.chainId, method, params })
        : null;
    return hedgedRace({ legs, fallback, delayMs: h.delayMs, isFinal: isFinalRpcError });
  }

  async _sequentialSend(method, params) {
    const senders = [(m, p) => this._primarySend(m, p), ...this._hedge.others.map((pr) => (m, p) => pr.send(m, p))];
    let lastError;
    for (const sendFn of senders) {
      try {
        return await sendFn(method, params);
      } catch (err) {
        lastError = err;
        if (!isTransportError(err)) throw err;
      }
    }
    throw lastError;
  }
}
