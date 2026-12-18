import {
  EIP5792_ERRORS, CALLS_STATUS, MAX_CALLS,
  wcChainToHex, hexChainToWc, buildCapabilities, parseSendCallsParams,
  computeCallsStatus, buildCallsStatus, newBundleId,
} from '../eip5792';

const ME = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const TO = '0x3333333333333333333333333333333333333333';
const CHAINS = ['eip155:1', 'eip155:56', 'eip155:8453'];

const req = (over = {}) => ([{
  version: '2.0.0', chainId: '0x1', from: ME, atomicRequired: false,
  calls: [{ to: TO, data: '0x095ea7b3', value: '0x0' }, { to: TO, data: '0x' }],
  ...over,
}]);

const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

describe('chain id helpers', () => {
  it('converts both ways', () => {
    expect(wcChainToHex('eip155:8453')).toBe('0x2105');
    expect(wcChainToHex('stellar:pubnet')).toBeNull();
    expect(hexChainToWc('0x2105')).toBe('eip155:8453');
    expect(hexChainToWc(56)).toBe('eip155:56');
    expect(hexChainToWc('abc')).toBeNull();
    expect(hexChainToWc(null)).toBeNull();
  });
});

describe('buildCapabilities', () => {
  it('reports atomic unsupported on every supported chain', () => {
    expect(buildCapabilities([ME], ME, CHAINS)).toEqual({
      '0x1': { atomic: { status: 'unsupported' } },
      '0x38': { atomic: { status: 'unsupported' } },
      '0x2105': { atomic: { status: 'unsupported' } },
    });
  });

  it('filters to the requested chains, ignoring unsupported ones', () => {
    expect(Object.keys(buildCapabilities([ME, ['0x1', '0x89']], ME, CHAINS))).toEqual(['0x1']);
  });

  it('is case-insensitive on the address and refuses other addresses', () => {
    expect(() => buildCapabilities([ME.toUpperCase().replace('0X', '0x')], ME, CHAINS)).not.toThrow();
    expect(codeOf(() => buildCapabilities([OTHER], ME, CHAINS))).toBe(EIP5792_ERRORS.UNAUTHORIZED);
  });
});

describe('parseSendCallsParams', () => {
  it('accepts a valid request', () => {
    const p = parseSendCallsParams(req(), ME, 'eip155:1', CHAINS);
    expect(p.wcChainId).toBe('eip155:1');
    expect(p.id).toBeNull();
    expect(p.calls).toEqual([
      { to: TO, data: '0x095ea7b3', value: '0x0' },
      { to: TO, data: '0x', value: '0x0' },
    ]);
  });

  it('keeps an app-provided id', () => {
    expect(parseSendCallsParams(req({ id: 'abc' }), ME, 'eip155:1', CHAINS).id).toBe('abc');
  });

  it('allows from to be omitted', () => {
    expect(() => parseSendCallsParams(req({ from: undefined }), ME, 'eip155:1', CHAINS)).not.toThrow();
  });

  it.each([
    ['atomicRequired', { atomicRequired: true }, EIP5792_ERRORS.ATOMICITY_NOT_SUPPORTED],
    ['other from', { from: OTHER }, EIP5792_ERRORS.UNAUTHORIZED],
    ['unsupported chain', { chainId: '0x89' }, EIP5792_ERRORS.UNSUPPORTED_CHAIN],
    ['required capability', { capabilities: { paymasterService: { url: 'x' } } }, EIP5792_ERRORS.UNSUPPORTED_CAPABILITY],
    ['no calls', { calls: [] }, EIP5792_ERRORS.INVALID_PARAMS],
    ['too many calls', { calls: Array(MAX_CALLS + 1).fill({ to: TO }) }, EIP5792_ERRORS.BUNDLE_TOO_LARGE],
    ['deployment', { calls: [{ data: '0x60' }] }, EIP5792_ERRORS.INVALID_PARAMS],
    ['call on other chain', { calls: [{ to: TO, chainId: '0x38' }] }, EIP5792_ERRORS.UNSUPPORTED_CHAIN],
    ['call required capability', { calls: [{ to: TO, capabilities: { foo: {} } }] }, EIP5792_ERRORS.UNSUPPORTED_CAPABILITY],
    ['empty id', { id: '' }, EIP5792_ERRORS.INVALID_PARAMS],
  ])('rejects %s', (_, over, code) => {
    expect(codeOf(() => parseSendCallsParams(req(over), ME, 'eip155:1', CHAINS))).toBe(code);
  });

  it('ignores optional capabilities', () => {
    const over = { capabilities: { paymasterService: { url: 'x', optional: true } } };
    expect(() => parseSendCallsParams(req(over), ME, 'eip155:1', CHAINS)).not.toThrow();
  });

  it('rejects a chainId that differs from the WalletConnect request chain', () => {
    expect(codeOf(() => parseSendCallsParams(req(), ME, 'eip155:56', CHAINS))).toBe(EIP5792_ERRORS.UNSUPPORTED_CHAIN);
  });
});

describe('computeCallsStatus', () => {
  const ok = { status: '0x1' };
  const bad = { status: '0x0' };

  it('is pending while executing or not mined', () => {
    expect(computeCallsStatus({ total: 2, txHashes: [], aborted: false }, [])).toBe(CALLS_STATUS.PENDING);
    expect(computeCallsStatus({ total: 2, txHashes: ['a'], aborted: false }, [ok])).toBe(CALLS_STATUS.PENDING);
    expect(computeCallsStatus({ total: 2, txHashes: ['a', 'b'], aborted: false }, [ok, null])).toBe(CALLS_STATUS.PENDING);
  });

  it('reports final states', () => {
    const b = { total: 2, txHashes: ['a', 'b'], aborted: false };
    expect(computeCallsStatus(b, [ok, ok])).toBe(CALLS_STATUS.CONFIRMED);
    expect(computeCallsStatus(b, [bad, bad])).toBe(CALLS_STATUS.REVERTED);
    expect(computeCallsStatus(b, [ok, bad])).toBe(CALLS_STATUS.PARTIAL_REVERT);
  });

  it('reports aborted batches', () => {
    expect(computeCallsStatus({ total: 2, txHashes: [], aborted: true }, [])).toBe(CALLS_STATUS.OFFCHAIN_FAILURE);
    expect(computeCallsStatus({ total: 2, txHashes: ['a'], aborted: true }, [null])).toBe(CALLS_STATUS.PENDING);
    expect(computeCallsStatus({ total: 2, txHashes: ['a'], aborted: true }, [ok])).toBe(CALLS_STATUS.PARTIAL_REVERT);
  });
});

describe('buildCallsStatus', () => {
  it('returns the EIP-5792 v2 shape', () => {
    const bundle = { id: 'x', version: '2.0.0', wcChainId: 'eip155:8453', total: 1, txHashes: ['0xh'], aborted: false };
    const receipt = {
      status: '0x1', blockHash: '0xb', blockNumber: '0x10', gasUsed: '0x5208', transactionHash: '0xh',
      logs: [{ address: TO, data: '0x', topics: [], logIndex: '0x0' }], cumulativeGasUsed: '0x1',
    };
    expect(buildCallsStatus(bundle, [receipt])).toEqual({
      version: '2.0.0', id: 'x', chainId: '0x2105', status: 200, atomic: false,
      receipts: [{
        logs: [{ address: TO, data: '0x', topics: [] }],
        status: '0x1', blockHash: '0xb', blockNumber: '0x10', gasUsed: '0x5208', transactionHash: '0xh',
      }],
    });
  });

  it('omits receipts while nothing is mined', () => {
    const bundle = { id: 'x', wcChainId: 'eip155:1', total: 1, txHashes: ['0xh'], aborted: false };
    expect(buildCallsStatus(bundle, [null])).not.toHaveProperty('receipts');
  });
});

describe('newBundleId', () => {
  it('is a random 32-byte hex string', () => {
    const a = newBundleId();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newBundleId()).not.toBe(a);
  });
});
