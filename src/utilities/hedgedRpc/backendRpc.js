import { BACKEND_RPC_TIMEOUT_MS } from './config';

const withTimeout = (promise, ms) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error('Backend RPC timeout');
      e.code = 'TIMEOUT';
      reject(e);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

export async function backendRpcSend({ chain, chainId, method, params, timeoutMs = BACKEND_RPC_TIMEOUT_MS }) {
  const { proxyRequest, PPOST } = require('../../Dashboard/exchange/crypto-exchange-front-end-main/src/api');
  const { res, err } = await withTimeout(
    proxyRequest(`/v1/evm/${chain}/rpc`, PPOST, { method, params: params ?? [], chainId }),
    timeoutMs,
  );
  if (err || !res) {
    const e = new Error(err?.message || 'Backend RPC failed');
    e.code = 'SERVER_ERROR';
    throw e;
  }
  if (res.error) {
    const inner = new Error(res.error.message || 'RPC error');
    inner.code = res.error.code;
    inner.data = res.error.data;
    const e = new Error('processing response error');
    e.code = 'SERVER_ERROR';
    e.error = inner;
    throw e;
  }
  if (!Object.prototype.hasOwnProperty.call(res, 'result')) {
    const e = new Error('Malformed backend RPC response');
    e.code = 'SERVER_ERROR';
    throw e;
  }
  return res.result;
}
