import { ethers } from 'ethers';

export const EIP5792_ERRORS = {
  UNSUPPORTED_CAPABILITY: 5700,
  UNSUPPORTED_CHAIN: 5710,
  DUPLICATE_ID: 5720,
  UNKNOWN_BUNDLE: 5730,
  BUNDLE_TOO_LARGE: 5740,
  ATOMICITY_NOT_SUPPORTED: 5760,
  UNAUTHORIZED: 4100,
  INVALID_PARAMS: -32602,
};

export const CALLS_STATUS = {
  PENDING: 100,
  CONFIRMED: 200,
  OFFCHAIN_FAILURE: 400,
  REVERTED: 500,
  PARTIAL_REVERT: 600,
};

export const MAX_CALLS = 10;
export const MAX_ID_LENGTH = 4096;

const rpcError = (code, message) => {
  const e = new Error(message);
  e.code = code;
  return e;
};

export const wcChainToHex = (wcChainId) => {
  const m = /^eip155:(\d+)$/.exec(wcChainId ?? '');
  return m ? `0x${Number(m[1]).toString(16)}` : null;
};

export const hexChainToWc = (chainId) => {
  if (chainId === undefined || chainId === null) return null;
  const s = String(chainId);
  const n = /^0x[0-9a-fA-F]+$/.test(s) ? parseInt(s, 16) : /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? `eip155:${n}` : null;
};

const assertNoRequiredCapabilities = (caps, where) => {
  if (caps == null) return;
  if (typeof caps !== 'object' || Array.isArray(caps)) {
    throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, `Invalid capabilities in ${where}`);
  }
  for (const [name, value] of Object.entries(caps)) {
    if (!value || value.optional !== true) {
      throw rpcError(EIP5792_ERRORS.UNSUPPORTED_CAPABILITY, `Unsupported capability: ${name}`);
    }
  }
};

export const buildCapabilities = (params, walletAddress, supportedWcChains) => {
  const [addr, requested] = Array.isArray(params) ? params : [];
  if (!addr || !walletAddress || addr.toLowerCase() !== walletAddress.toLowerCase()) {
    throw rpcError(EIP5792_ERRORS.UNAUTHORIZED, 'Address is not connected');
  }
  let hexes = supportedWcChains.map(wcChainToHex).filter(Boolean);
  if (Array.isArray(requested) && requested.length > 0) {
    const want = new Set(requested.map((c) => wcChainToHex(hexChainToWc(c))).filter(Boolean));
    hexes = hexes.filter((h) => want.has(h));
  }
  const out = {};
  for (const h of hexes) out[h] = { atomic: { status: 'unsupported' } };
  return out;
};

export const parseSendCallsParams = (params, walletAddress, requestWcChainId, supportedWcChains) => {
  const p = Array.isArray(params) ? params[0] : params;
  if (!p || typeof p !== 'object') throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, 'Missing sendCalls params');

  if (p.from != null && (!walletAddress || String(p.from).toLowerCase() !== walletAddress.toLowerCase())) {
    throw rpcError(EIP5792_ERRORS.UNAUTHORIZED, '"from" is not the connected wallet');
  }

  const wcChainId = hexChainToWc(p.chainId);
  if (!wcChainId || !supportedWcChains.includes(wcChainId)) {
    throw rpcError(EIP5792_ERRORS.UNSUPPORTED_CHAIN, `Unsupported chain: ${p.chainId}`);
  }
  if (requestWcChainId && requestWcChainId !== wcChainId) {
    throw rpcError(EIP5792_ERRORS.UNSUPPORTED_CHAIN, 'chainId does not match the request chain');
  }

  if (p.atomicRequired === true) {
    throw rpcError(EIP5792_ERRORS.ATOMICITY_NOT_SUPPORTED, 'This wallet cannot execute calls atomically');
  }

  if (p.id != null && (typeof p.id !== 'string' || p.id.length === 0 || p.id.length > MAX_ID_LENGTH)) {
    throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, 'Invalid id');
  }

  assertNoRequiredCapabilities(p.capabilities, 'request');

  if (!Array.isArray(p.calls) || p.calls.length === 0) {
    throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, 'No calls');
  }
  if (p.calls.length > MAX_CALLS) {
    throw rpcError(EIP5792_ERRORS.BUNDLE_TOO_LARGE, `At most ${MAX_CALLS} calls per batch`);
  }

  const calls = p.calls.map((c, i) => {
    if (!c || typeof c !== 'object') throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, `Invalid call ${i}`);
    assertNoRequiredCapabilities(c.capabilities, `call ${i}`);
    if (c.chainId != null && hexChainToWc(c.chainId) !== wcChainId) {
      throw rpcError(EIP5792_ERRORS.UNSUPPORTED_CHAIN, `Call ${i} is for another chain`);
    }
    if (!c.to) throw rpcError(EIP5792_ERRORS.INVALID_PARAMS, `Call ${i}: contract deployment is not supported`);
    return { to: c.to, value: c.value ?? '0x0', data: c.data ?? '0x' };
  });

  return {
    version: typeof p.version === 'string' ? p.version : '2.0.0',
    id: p.id ?? null,
    wcChainId,
    atomicRequired: false,
    calls,
  };
};

export const newBundleId = () => ethers.utils.hexlify(ethers.utils.randomBytes(32));

export const computeCallsStatus = (bundle, receipts) => {
  const sent = bundle.txHashes?.length ?? 0;
  if (sent === 0) return bundle.aborted ? CALLS_STATUS.OFFCHAIN_FAILURE : CALLS_STATUS.PENDING;
  if (receipts.some((r) => !r)) return CALLS_STATUS.PENDING;
  if (!bundle.aborted && sent < bundle.total) return CALLS_STATUS.PENDING;

  const ok = receipts.filter((r) => receiptSucceeded(r)).length;
  if (bundle.aborted) return CALLS_STATUS.PARTIAL_REVERT;
  if (ok === sent) return CALLS_STATUS.CONFIRMED;
  if (ok === 0) return CALLS_STATUS.REVERTED;
  return CALLS_STATUS.PARTIAL_REVERT;
};

const receiptSucceeded = (r) => r && (r.status === '0x1' || r.status === 1 || r.status === true);

export const toCallsReceipt = (r) => ({
  logs: (r.logs ?? []).map((l) => ({ address: l.address, data: l.data, topics: l.topics })),
  status: receiptSucceeded(r) ? '0x1' : '0x0',
  blockHash: r.blockHash,
  blockNumber: r.blockNumber,
  gasUsed: r.gasUsed,
  transactionHash: r.transactionHash,
});

export const buildCallsStatus = (bundle, receipts) => {
  const status = computeCallsStatus(bundle, receipts);
  const mined = receipts.filter(Boolean);
  return {
    version: bundle.version ?? '2.0.0',
    id: bundle.id,
    chainId: wcChainToHex(bundle.wcChainId),
    status,
    atomic: false,
    ...(mined.length ? { receipts: mined.map(toCallsReceipt) } : {}),
  };
};
