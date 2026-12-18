import { ethers } from 'ethers';
import {
  ONEINCH_LOP,
  PERMIT_TYPES,
  assertEip2612Permit,
  assertEip2612Signer,
  buildEip2612Permit,
  expectedEip2612MakerPermit,
} from '../fusionEip2612';
import { assertFusionOrder, ONEINCH_LOP as GUARD_LOP } from '../swapGuard';
import { EXTENSION_FIELDS, decodeExtension } from '../fusionExtension';

jest.mock('react-native', () => ({ NativeModules: {} }));
jest.mock('../hedgedRpc', () => ({ providerForChain: jest.fn() }));
jest.mock('../TokenUtils', () => ({ CHAINS: {}, isNativeTokenAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' }));
jest.mock('../rpcPool', () => ({ createRpcPool: jest.fn() }));

const fx = require('../../rwa/__tests__/fixtures/fusionOrderBsc.json');

const NOW = 1_800_000_000;
const CHAIN = 56;
const TOKEN = fx.tokenIn;
const AMOUNT = fx.amountUnits;
const WALLET = fx.wallet;
const clone = (o) => JSON.parse(JSON.stringify(o));

const backendTyped = (over = {}) => ({
  domain: { name: 'Token', version: '1', chainId: CHAIN, verifyingContract: ethers.utils.getAddress(TOKEN) },
  types: PERMIT_TYPES,
  primaryType: 'Permit',
  message: {
    owner: ethers.utils.getAddress(WALLET),
    spender: ethers.utils.getAddress(ONEINCH_LOP),
    value: AMOUNT,
    nonce: '3',
    deadline: String(NOW + 1800),
  },
  ...over,
});
const check = (td, over = {}) => assertEip2612Permit(td, {
  chainId: CHAIN, token: TOKEN, wallet: WALLET, amountWei: AMOUNT, nowSec: NOW, ...over,
});
const withMessage = (fn) => { const td = clone(backendTyped()); fn(td.message); return td; };

test('1inch LOP matches the swap guard', () => {
  expect(ONEINCH_LOP).toBe(GUARD_LOP);
});

describe('Permit the app agrees to sign', () => {
  test('the backend request is accepted and its values returned', () => {
    expect(check(backendTyped())).toEqual({
      domain: { name: 'Token', version: '1', chainId: CHAIN, verifyingContract: ethers.utils.getAddress(TOKEN) },
      values: { value: AMOUNT, nonce: '3', deadline: String(NOW + 1800) },
    });
  });

  test.each([
    ['another spender', (m) => { m.spender = '0x1111111111111111111111111111111111111111'; }, /unknown contract/],
    ['another owner', (m) => { m.owner = fx.tokenOut; }, /not for your wallet/],
    ['more than typed', (m) => { m.value = (BigInt(AMOUNT) + 1n).toString(); }, /different amount/],
    ['unlimited', (m) => { m.value = ethers.constants.MaxUint256.toString(); }, /different amount/],
    ['already expired', (m) => { m.deadline = String(NOW + 30); }, /expired/],
    ['deadline too far', (m) => { m.deadline = String(NOW + 7200); }, /too long/],
    ['malformed nonce', (m) => { m.nonce = '-1'; }, /malformed/],
  ])('refused: %s', (_name, edit, err) => {
    expect(() => check(withMessage(edit))).toThrow(err);
  });

  test('refused: other token contract, chain, type, salt or fields', () => {
    const t = backendTyped();
    expect(() => check({ ...t, domain: { ...t.domain, verifyingContract: fx.tokenOut } })).toThrow(/different token/);
    expect(() => check({ ...t, domain: { ...t.domain, chainId: 1 } })).toThrow(/another chain/);
    expect(() => check({ ...t, domain: { ...t.domain, salt: ethers.constants.HashZero } })).toThrow(/malformed/);
    expect(() => check({ ...t, primaryType: 'PermitSingle' })).toThrow(/unexpected permit type/);
    const types = clone(PERMIT_TYPES);
    types.Permit[2].type = 'uint160';
    expect(() => check({ ...t, types })).toThrow(/malformed/);
  });

  test('the signed data is rebuilt locally and its signature checked', async () => {
    const w = ethers.Wallet.createRandom();
    const { domain, values } = check(backendTyped(), { wallet: WALLET });
    const typed = buildEip2612Permit({ domain, wallet: w.address, values });
    const sig = await w._signTypedData(typed.domain, PERMIT_TYPES, typed.message);
    expect(() => assertEip2612Signer(typed, sig, w.address)).not.toThrow();
    expect(() => assertEip2612Signer(typed, sig, WALLET)).toThrow(/not from your wallet/);
  });
});

test('makerPermit: token + permit(owner, spender, value, deadline, v, r, s): 20 + 224 bytes', async () => {
  const w = ethers.Wallet.createRandom();
  const { domain, values } = check(backendTyped());
  const typed = buildEip2612Permit({ domain, wallet: w.address, values });
  const sig = await w._signTypedData(typed.domain, PERMIT_TYPES, typed.message);
  const mp = expectedEip2612MakerPermit({ wallet: w.address, token: TOKEN, values, signature: sig });
  expect(ethers.utils.hexDataLength(mp)).toBe(20 + 224);
  expect(mp.slice(0, 42)).toBe(TOKEN.toLowerCase());
  const [owner, spender, value, deadline, v] = ethers.utils.defaultAbiCoder.decode(
    ['address', 'address', 'uint256', 'uint256', 'uint8', 'bytes32', 'bytes32'],
    `0x${mp.slice(42)}`
  );
  expect(owner).toBe(w.address);
  expect(spender.toLowerCase()).toBe(ONEINCH_LOP);
  expect(value.toString()).toBe(AMOUNT);
  expect(deadline.toString()).toBe(String(NOW + 1800));
  expect([27, 28]).toContain(v);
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

const MP = `${TOKEN.toLowerCase()}${'ab'.repeat(224)}`;
const OTHER = `${TOKEN.toLowerCase()}${'cd'.repeat(224)}`;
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
  const permitOrder = (makerPermit, { permit2Flag = false } = {}) => {
    const ext = encodeExtension({ ...decodeExtension(fx.extension), makerPermit });
    const td = clone(fx.typedData);
    td.message = bind(td.message, ext);
    if (permit2Flag) td.message.makerTraits = (BigInt(td.message.makerTraits) | USE_PERMIT2).toString();
    return { td, ext };
  };

  test('exactly the signed makerPermit passes', () => {
    const { td, ext } = permitOrder(MP);
    expect(() => assertFusionOrder(td, guardOpts({ extension: ext, eip2612: { makerPermit: MP } }))).not.toThrow();
  });

  test('another permit, a missing one, or a Permit2 flag is refused', () => {
    let o = permitOrder(OTHER);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = permitOrder('0x');
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = permitOrder(MP, { permit2Flag: true });
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/unexpected permit/);
  });
});

describe('swap guard, order paying the wallet directly', () => {
  const direct = (makerPermit, { permit2Flag = false, bound = true } = {}) => {
    const td = clone(fx.typedData);
    td.message.receiver = ethers.constants.AddressZero;
    if (permit2Flag) td.message.makerTraits = (BigInt(td.message.makerTraits) | USE_PERMIT2).toString();
    const ext = makerPermit === null ? undefined : encodeExtension({ makerPermit });
    if (ext && bound) td.message = bind(td.message, ext);
    return { td, ext };
  };

  test('the signed makerPermit passes', () => {
    const o = direct(MP);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).not.toThrow();
  });

  test('missing, other or unbound permit, or a Permit2 flag, is refused', () => {
    let o = direct(null);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/missing its permit/);
    o = direct(OTHER);
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/unexpected permit/);
    o = direct(MP, { bound: false });
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/does not match/);
    o = direct(MP, { permit2Flag: true });
    expect(() => assertFusionOrder(o.td, guardOpts({ extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/unexpected permit/);
  });

  test('refused for cross-chain orders, and together with Permit2', () => {
    const o = direct(MP);
    expect(() => assertFusionOrder(o.td, guardOpts({ crossChain: true, extension: o.ext, eip2612: { makerPermit: MP } }))).toThrow(/same-chain/);
    expect(() => assertFusionOrder(o.td, guardOpts({
      extension: o.ext, eip2612: { makerPermit: MP }, permit2: { makerPermit: MP },
    }))).toThrow(/two permits/);
  });
});
