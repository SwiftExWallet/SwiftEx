import { ethers } from 'ethers';
import {
  ONEINCH_LOP,
  PERMIT2_ADDRESS,
  PERMIT_SINGLE_TYPES,
  assertPermitSigner,
  assertPermitSingle,
  buildPermitSingle,
  expectedMakerPermit,
} from '../fusionPermit2';
import { assertFusionOrder, ONEINCH_LOP as GUARD_LOP, PERMIT2 as GUARD_PERMIT2 } from '../swapGuard';
import { EXTENSION_FIELDS, decodeExtension } from '../fusionExtension';
import { FUSION_SPENDERS } from '../FusionAllowance';

jest.mock('react-native', () => ({ NativeModules: {} }));
jest.mock('../hedgedRpc', () => ({ providerForChain: jest.fn() }));
jest.mock('../TokenUtils', () => ({ CHAINS: {}, isNativeTokenAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }));
jest.mock('../rpcPool', () => ({ createRpcPool: jest.fn() }));

const fx = require('../../rwa/__tests__/fixtures/fusionOrderBsc.json');

const NOW = 1_800_000_000;
const CHAIN = 56;
const TOKEN = fx.tokenIn;
const AMOUNT = fx.amountUnits;
const clone = (o) => JSON.parse(JSON.stringify(o));

const backendTyped = (over = {}) => ({
  domain: { name: 'Permit2', chainId: CHAIN, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
  types: PERMIT_SINGLE_TYPES,
  primaryType: 'PermitSingle',
  message: {
    details: { token: ethers.utils.getAddress(TOKEN), amount: AMOUNT, expiration: String(NOW + 1800), nonce: '3' },
    spender: ethers.utils.getAddress(ONEINCH_LOP),
    sigDeadline: String(NOW + 1800),
  },
  ...over,
});
const check = (td, over = {}) => assertPermitSingle(td, { chainId: CHAIN, token: TOKEN, amountWei: AMOUNT, nowSec: NOW, ...over });
const withMessage = (fn) => { const td = clone(backendTyped()); fn(td.message); return td; };

describe('constants', () => {
  test('Permit2 and 1inch LOP match the swap guard and the allowance helper', () => {
    expect(PERMIT2_ADDRESS).toBe(GUARD_PERMIT2);
    expect(ONEINCH_LOP).toBe(GUARD_LOP);
    expect(FUSION_SPENDERS.PERMIT2).toBe(PERMIT2_ADDRESS);
    expect(FUSION_SPENDERS.LOP).toBe(ONEINCH_LOP);
  });
});

describe('PermitSingle the app agrees to sign', () => {
  test('the backend request is accepted and its values returned', () => {
    expect(check(backendTyped())).toEqual({
      amount: AMOUNT, expiration: String(NOW + 1800), nonce: '3', sigDeadline: String(NOW + 1800),
    });
  });

  test.each([
    ['another spender', (m) => { m.spender = '0x1111111111111111111111111111111111111111'; }, /unknown contract/],
    ['another token', (m) => { m.details.token = fx.tokenOut; }, /different token/],
    ['more than typed', (m) => { m.details.amount = (BigInt(AMOUNT) + 1n).toString(); }, /different amount/],
    ['less than typed', (m) => { m.details.amount = (BigInt(AMOUNT) - 1n).toString(); }, /different amount/],
    ['already expired', (m) => { m.details.expiration = String(NOW + 30); }, /expired/],
    ['deadline too far', (m) => { m.sigDeadline = String(NOW + 7200); }, /too long/],
    ['allowance too long', (m) => { m.details.expiration = String(NOW + 86400 * 30); }, /too long/],
    ['malformed nonce', (m) => { m.details.nonce = '-1'; }, /malformed/],
  ])('refused: %s', (_name, edit, err) => {
    expect(() => check(withMessage(edit))).toThrow(err);
  });

  test('refused: other contract, chain, type or fields', () => {
    const t = backendTyped();
    expect(() => check({ ...t, domain: { ...t.domain, verifyingContract: fx.tokenOut } })).toThrow(/another contract/);
    expect(() => check({ ...t, domain: { ...t.domain, name: 'Permit3' } })).toThrow(/another contract/);
    expect(() => check({ ...t, domain: { ...t.domain, chainId: 1 } })).toThrow(/another chain/);
    expect(() => check({ ...t, domain: { ...t.domain, version: '1' } })).toThrow(/malformed/);
    expect(() => check({ ...t, primaryType: 'PermitBatch' })).toThrow(/unexpected Permit2 type/);
    const types = clone(PERMIT_SINGLE_TYPES);
    types.PermitDetails[1].type = 'uint256';
    expect(() => check({ ...t, types })).toThrow(/malformed/);
  });

  test('the signed data is rebuilt locally and its signature checked', async () => {
    const w = ethers.Wallet.createRandom();
    const values = check(backendTyped());
    const typed = buildPermitSingle({ chainId: CHAIN, token: TOKEN, values });
    expect(typed.types.EIP712Domain.map((f) => f.name)).toEqual(['name', 'chainId', 'verifyingContract']);
    const sig = await w._signTypedData(typed.domain, PERMIT_SINGLE_TYPES, typed.message);
    expect(() => assertPermitSigner(typed, sig, w.address)).not.toThrow();
    expect(() => assertPermitSigner(typed, sig, fx.wallet)).toThrow(/not from your wallet/);
  });
});

describe('makerPermit', () => {
  test('token + permit(owner, PermitSingle, 64-byte signature): 20 + 352 bytes', async () => {
    const w = ethers.Wallet.createRandom();
    const values = check(backendTyped());
    const typed = buildPermitSingle({ chainId: CHAIN, token: TOKEN, values });
    const sig = await w._signTypedData(typed.domain, PERMIT_SINGLE_TYPES, typed.message);
    const mp = expectedMakerPermit({ wallet: w.address, token: TOKEN, values, signature: sig });
    expect(ethers.utils.hexDataLength(mp)).toBe(20 + 352);
    expect(mp.slice(0, 42)).toBe(TOKEN.toLowerCase());
    const [owner, permit, compact] = ethers.utils.defaultAbiCoder.decode(
      ['address', 'tuple(tuple(address,uint160,uint48,uint48),address,uint256)', 'bytes'],
      `0x${mp.slice(42)}`
    );
    expect(owner).toBe(w.address);
    expect(permit[1].toLowerCase()).toBe(ONEINCH_LOP);
    expect(permit[0][1].toString()).toBe(AMOUNT);
    expect(ethers.utils.hexDataLength(compact)).toBe(64);
  });
});

const USE_PERMIT2 = 1n << 248n;
const encodeExtension = (fields) => {
  let offsets = 0n;
  let end = 0;
  let body = '';
  EXTENSION_FIELDS.forEach((f, i) => {
    const hex = (fields[f] || '0x').slice(2);
    body += hex;
    end += hex.length / 2;
    offsets |= BigInt(end) << BigInt(32 * i);
  });
  return `0x${offsets.toString(16).padStart(64, '0')}${body}${(fields.customData || '0x').slice(2)}`;
};
const UINT160 = (1n << 160n) - 1n;
const bind = (message, ext) => ({
  ...message,
  salt: ((BigInt(message.salt) & ~UINT160) | (BigInt(ethers.utils.keccak256(ext)) & UINT160)).toString(),
});

const MP = `${TOKEN.toLowerCase()}${'ab'.repeat(352)}`;
const guardOpts = (over = {}) => ({
  wallet: fx.wallet,
  fromToken: { address: fx.tokenIn },
  toToken: { address: fx.tokenOut },
  amountWei: fx.amountUnits,
  chainId: CHAIN,
  crossChain: false,
  minTakingAmount: fx.minReceived,
  ...over,
});

describe('swap guard, fee-bearing order (real captured BNB order)', () => {
  const permit2Order = (makerPermit, { flag = true } = {}) => {
    const ext = encodeExtension({ ...decodeExtension(fx.extension), makerPermit });
    const td = clone(fx.typedData);
    td.message = bind(td.message, ext);
    if (flag) td.message.makerTraits = (BigInt(td.message.makerTraits) | USE_PERMIT2).toString();
    return { td, ext };
  };

  test('unchanged without Permit2: the real order passes, a Permit2 one is refused', () => {
    expect(() => assertFusionOrder(clone(fx.typedData), guardOpts({ extension: fx.extension }))).not.toThrow();
    const { td, ext } = permit2Order(MP);
    expect(() => assertFusionOrder(td, guardOpts({ extension: ext }))).toThrow(/unexpected permit/);
  });

  test('Permit2 asked: exactly the signed makerPermit passes', () => {
    const { td, ext } = permit2Order(MP);
    expect(() => assertFusionOrder(td, guardOpts({ extension: ext, permit2: { makerPermit: MP } }))).not.toThrow();
  });

  test('Permit2 asked, allowance already there: no makerPermit passes', () => {
    const { td, ext } = permit2Order('0x');
    expect(() => assertFusionOrder(td, guardOpts({ extension: ext, permit2: { makerPermit: '0x' } }))).not.toThrow();
  });

  test('Permit2 asked: another permit, a missing one, or no Permit2 flag is refused', () => {
    const other = `${TOKEN.toLowerCase()}${'cd'.repeat(352)}`;
    let o = permit2Order(other);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = permit2Order('0x');
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = permit2Order(MP, { flag: false });
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/does not use Permit2/);
  });
});

describe('swap guard, order paying the wallet directly', () => {
  const direct = (makerPermit, { flag = true } = {}) => {
    const td = clone(fx.typedData);
    td.message.receiver = ethers.constants.AddressZero;
    if (flag) td.message.makerTraits = (BigInt(td.message.makerTraits) | USE_PERMIT2).toString();
    const ext = makerPermit === null ? undefined : encodeExtension({ makerPermit });
    return { td, ext };
  };

  test('Permit2 asked: the signed makerPermit, or none with none expected, passes', () => {
    let o = direct(MP);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).not.toThrow();
    o = direct(null);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: '0x' } }))).not.toThrow();
  });

  test('Permit2 asked: missing or other permit, or no flag, is refused', () => {
    let o = direct(null);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = direct(`${TOKEN.toLowerCase()}${'cd'.repeat(352)}`);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = direct(MP, { flag: false });
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/does not use Permit2/);
  });

  test('Permit2 is refused for cross-chain orders', () => {
    const o = direct(MP);
    expect(() => assertFusionOrder(o.td, guardOpts({ crossChain: true, extension: o.ext, permit2: { makerPermit: MP } }))).toThrow(/same-chain/);
  });
});
