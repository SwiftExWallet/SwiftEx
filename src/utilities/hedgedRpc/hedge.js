export const READ_METHODS = new Set([
  'eth_chainId',
  'net_version',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_getTransactionCount',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getCode',
  'eth_getLogs',
]);

export const isReadMethod = (method) => READ_METHODS.has(method);

const innerRpcError = (err) => {
  if (err && typeof err.code === 'number') return err;
  if (err?.error && typeof err.error.code === 'number') return err.error;
  return null;
};

const FINAL_MESSAGE =
  /revert|insufficient funds|gas required exceeds|out of gas|intrinsic gas|nonce too (low|high)|invalid opcode/i;

export const isFinalRpcError = (err) => {
  if (!err) return false;
  if (err.code === 'CALL_EXCEPTION') return true;
  const inner = innerRpcError(err);
  if (!inner) return false;
  if (inner.code === 3) return true;
  return FINAL_MESSAGE.test(String(inner.message || ''));
};

export const isTransportError = (err) => {
  if (!err) return false;
  if (innerRpcError(err)) return false;
  return (
    err.code === 'SERVER_ERROR' ||
    err.code === 'TIMEOUT' ||
    err.code === 'NETWORK_ERROR' ||
    err.name === 'TypeError'
  );
};

export function hedgedRace({ legs = [], fallback = null, delayMs, isFinal = () => false }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let running = 0;
    let fallbackStarted = false;
    let timer = null;
    const legErrors = new Array(legs.length);
    let fallbackError;

    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (ok) resolve(value);
      else reject(value);
    };

    const firstError = () => legErrors.find((e) => e !== undefined) ?? fallbackError;

    const onAllFailed = () => {
      if (fallback && !fallbackStarted) startFallback();
      else finish(false, firstError() ?? new Error('All RPC endpoints failed'));
    };

    const run = (fn, onError) => {
      running += 1;
      let p;
      try {
        p = Promise.resolve(fn());
      } catch (e) {
        p = Promise.reject(e);
      }
      p.then(
        (value) => finish(true, value),
        (err) => {
          running -= 1;
          if (settled) return;
          onError(err);
          if (isFinal(err)) return finish(false, err);
          if (running === 0) onAllFailed();
        },
      );
    };

    function startFallback() {
      if (settled || fallbackStarted) return;
      fallbackStarted = true;
      if (timer) clearTimeout(timer);
      timer = null;
      run(fallback, (err) => {
        fallbackError = err;
      });
    }

    legs.forEach((leg, i) =>
      run(leg, (err) => {
        legErrors[i] = err;
      }),
    );

    if (!legs.length) {
      if (fallback) startFallback();
      else finish(false, new Error('No RPC configured'));
    } else if (fallback && !settled) {
      timer = setTimeout(startFallback, delayMs);
    }
  });
}
