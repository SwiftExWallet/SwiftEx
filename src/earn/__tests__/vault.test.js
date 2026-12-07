import {Networks} from '@stellar/stellar-sdk/axios';

const mockEnv = {};
const mockFake = {};

jest.mock('../config', () => ({getEarnEnvironment: () => mockEnv}));
jest.mock('../../utilities/NativeSign', () => ({nativeSign: jest.fn()}));
jest.mock('@stellar/stellar-sdk/axios', () => {
  const actual = jest.requireActual('@stellar/stellar-sdk/axios');
  return {...actual, rpc: {...actual.rpc, Server: jest.fn(() => mockFake)}};
});

let sdk;
let svc;
let nativeSign;
let totals;
let userShares;
let sendResult;
let txStatuses;
let user;
let vault;

const sim = v => ({transactionData: {}, result: {retval: sdk.nativeToScVal(v, {type: 'i128'})}});
// SDK v17 exposes XDR fields as properties, older versions as accessor functions
const get = (o, k) => (typeof o[k] === 'function' ? o[k]() : o[k]);
const invoke = tx => get(tx.operations[0].func, 'invokeContract');
const fnName = tx => get(invoke(tx), 'functionName').toString();

function load() {
  jest.isolateModules(() => {
    sdk = require('@stellar/stellar-sdk/axios');
    svc = require('../service');
    nativeSign = require('../../utilities/NativeSign').nativeSign;
  });
  user = sdk.Keypair.random().publicKey();
  const c = n => sdk.StrKey.encodeContract(Buffer.alloc(32, n));
  vault = {
    id: 'usdc',
    vaultAddress: c(1),
    strategyAddress: c(2),
    vaultManager: sdk.Keypair.random().publicKey(),
    underlyingAsset: {contractId: c(3), symbol: 'USDC'},
  };
  Object.assign(mockEnv, {
    rpcUrl: 'https://rpc.invalid',
    networkPassphrase: Networks.TESTNET,
    signerNetwork: 'testnet',
    horizonUrl: '',
    vaults: [],
  });
  totals = {funds: 2000n, supply: 1000n};
  userShares = 500n;
  sendResult = {status: 'PENDING', hash: 'abc'};
  txStatuses = [];
  Object.assign(mockFake, {
    getAccount: jest.fn(async a => new sdk.Account(a, '1')),
    prepareTransaction: jest.fn(async tx => tx),
    sendTransaction: jest.fn(async () => sendResult),
    getTransaction: jest.fn(async () => ({status: txStatuses.shift() || 'NOT_FOUND'})),
    simulateTransaction: jest.fn(async tx => {
      const m = fnName(tx);
      if (m === 'fetch_total_managed_funds') {
        const e = {total_amount: totals.funds, idle_amount: totals.funds, invested_amount: 0n};
        return {transactionData: {}, result: {retval: sdk.nativeToScVal([e])}};
      }
      if (m === 'total_supply') return sim(totals.supply);
      if (m === 'get_fees') return sim(0);
      if (m === 'balance') return sim(userShares);
      return {error: 'unexpected ' + m};
    }),
  });
}

const args = xdr => get(invoke(sdk.TransactionBuilder.fromXDR(xdr, Networks.TESTNET)), 'args');

beforeEach(load);

describe('Vault: parseUnits', () => {
  test('FAIL: "abc" -> 0n', () => expect(svc.parseUnits('abc')).toBe(0n));
  test('FAIL: "" -> 0n', () => expect(svc.parseUnits('')).toBe(0n));
  test('OK: "1,000.5" -> 10005000000n', () => expect(svc.parseUnits('1,000.5')).toBe(10005000000n));
  test('OK: "1.123456789" truncates to 11234567n', () => expect(svc.parseUnits('1.123456789')).toBe(11234567n));
});

describe('Vault: share conversion', () => {
  test('OK: empty vault deposits 1:1', () => expect(svc.convertToShares(500n, 0n, 0n)).toBe(500n));
  test('OK: shares proportional to totals', () => {
    expect(svc.convertToShares(100n, 2000n, 1000n)).toBe(50n);
    expect(svc.convertToAssets(50n, 2000n, 1000n)).toBe(100n);
  });
  test('OK: zero shares -> 0n assets', () => expect(svc.convertToAssets(0n, 2000n, 1000n)).toBe(0n));
});

describe('Vault: buildDeposit', () => {
  test('FAIL: amount 0 -> "Enter a valid amount."', async () => {
    await expect(svc.buildDeposit(vault, user, 0n)).rejects.toThrow('Enter a valid amount.');
  });
  test('FAIL: account not activated -> "not activated on this network"', async () => {
    mockFake.getAccount.mockRejectedValue(new Error('404'));
    await expect(svc.buildDeposit(vault, user, 100n)).rejects.toThrow('not activated on this network');
  });
  test('FAIL: missing RPC URL -> deposit reports "not activated", known quirk unchanged', async () => {
    // loadAccount swallows the getRpc error, so the user sees a misleading message; pinned, not endorsed
    mockEnv.rpcUrl = '';
    await expect(svc.buildDeposit(vault, user, 100n)).rejects.toThrow(
      'Your Stellar account is not activated on this network. Fund it with XLM first.',
    );
  });
  test('OK: min shares = expected times 9950/10000', async () => {
    const r = await svc.buildDeposit(vault, user, 2000n);
    expect(r.expectedShares).toBe(1000n);
    const a = args(r.xdr);
    expect(sdk.scValToNative(a[0])).toEqual([2000n]);
    expect(sdk.scValToNative(a[1])).toEqual([(1000n * 9950n) / 10000n]);
  });
});

describe('Vault: buildWithdraw', () => {
  test('FAIL: no shares -> "You have no shares in this vault."', async () => {
    userShares = 0n;
    await expect(svc.buildWithdraw(vault, user, 100n)).rejects.toThrow('You have no shares in this vault.');
  });
  test('OK: amount above position -> capped to user shares', async () => {
    const r = await svc.buildWithdraw(vault, user, 100000n);
    expect(r.shares).toBe(500n);
    expect(r.userShares).toBe(500n);
  });
  test('OK: all=true -> withdraws every share', async () => {
    const r = await svc.buildWithdraw(vault, user, 0n, {all: true});
    expect(r.shares).toBe(500n);
    expect(r.expectedAssets).toBe(1000n);
  });
});

describe('Vault: signXdr', () => {
  test('FAIL: signer returns no signedXDR -> "Invalid signed XDR"', async () => {
    nativeSign.mockResolvedValue({});
    await expect(svc.signXdr('AAAA')).rejects.toThrow('Invalid signed XDR');
  });
});

describe('Vault: submitSigned', () => {
  const signed = async () => (await svc.buildDeposit(vault, user, 100n)).xdr;
  test('FAIL: RPC ERROR -> rejected', async () => {
    sendResult = {status: 'ERROR'};
    await expect(svc.submitSigned(await signed())).rejects.toThrow('Transaction rejected by Soroban RPC');
  });
  test('FAIL: TRY_AGAIN_LATER -> "Network busy, try again."', async () => {
    sendResult = {status: 'TRY_AGAIN_LATER'};
    await expect(svc.submitSigned(await signed())).rejects.toThrow('Network busy, try again.');
  });
});

describe('Vault: waitForTx', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  test('FAIL: on-chain FAILED -> "Transaction failed on-chain."', async () => {
    txStatuses = ['NOT_FOUND', 'FAILED'];
    const p = expect(svc.waitForTx('h')).rejects.toThrow('Transaction failed on-chain.');
    await jest.advanceTimersByTimeAsync(3000);
    await p;
  });
  test('FAIL: missing RPC URL -> "Soroban RPC URL missing"', async () => {
    mockEnv.rpcUrl = '';
    await expect(svc.waitForTx('h')).rejects.toThrow('Soroban RPC URL missing');
  });
  test('FAIL: never confirms -> "Confirmation timed out"', async () => {
    const p = expect(svc.waitForTx('h', 3)).rejects.toThrow('Confirmation timed out');
    await jest.advanceTimersByTimeAsync(4500);
    await p;
    expect(mockFake.getTransaction).toHaveBeenCalledTimes(3);
  });
});

describe('Vault: humanError', () => {
  test('FAIL: user cancelled -> "Transaction was cancelled."', () =>
    expect(svc.humanError(new Error('USER_CANCEL'), 'deposit')).toBe('Transaction was cancelled.'));
  test('FAIL: deposit #13 -> "Not enough USDC in your wallet."', () =>
    expect(svc.humanError(new Error('Error(Contract, #13)'), 'deposit')).toBe('Not enough USDC in your wallet.'));
  test('FAIL: trustline -> "Add USDC to your Stellar wallet first."', () =>
    expect(svc.humanError(new Error('missing trustline'), 'withdraw')).toBe('Add USDC to your Stellar wallet first.'));
  test('FAIL: liquidity -> "Pool liquidity is constrained right now. Try a smaller amount."', () =>
    expect(svc.humanError(new Error('insufficient liquidity'), 'withdraw')).toBe(
      'Pool liquidity is constrained right now. Try a smaller amount.',
    ));
});
