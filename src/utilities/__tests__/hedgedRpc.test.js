import { ethers } from 'ethers';
import {
  hedgedRace,
  isFinalRpcError,
  isTransportError,
  isReadMethod,
} from '../hedgedRpc/hedge';

jest.mock('../hedgedRpc/config', () => ({
  HEDGED_RPC_ENABLED: true,
  HEDGE_BACKEND_DELAY_MS: 1500,
  BACKEND_RPC_TIMEOUT_MS: 10000,
  backendChainFor: () => 'eth',
}));
jest.mock('../hedgedRpc/backendRpc', () => ({ backendRpcSend: jest.fn() }));

const { backendRpcSend } = require('../hedgedRpc/backendRpc');
const { HedgedJsonRpcProvider } = require('../hedgedRpc/HedgedJsonRpcProvider');

const later = (ms, value, fail = false) =>
  new Promise((resolve, reject) => setTimeout(() => (fail ? reject(value) : resolve(value)), ms));
const never = () => new Promise(() => {});
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const transportErr = () => Object.assign(new Error('bad response'), { code: 'SERVER_ERROR', status: 503 });
const rpcErr = (code, message) =>
  Object.assign(new Error('processing response error'), {
    code: 'SERVER_ERROR',
    error: Object.assign(new Error(message), { code }),
  });

describe('error classification', () => {
  test('reverts and insufficient funds are final', () => {
    expect(isFinalRpcError(rpcErr(3, 'execution reverted: nope'))).toBe(true);
    expect(isFinalRpcError(rpcErr(-32000, 'execution reverted'))).toBe(true);
    expect(isFinalRpcError(rpcErr(-32000, 'insufficient funds for gas * price + value'))).toBe(true);
    expect(isFinalRpcError({ code: 'CALL_EXCEPTION' })).toBe(true);
  });
  test('rate limits, unsupported methods and transport errors are not final', () => {
    expect(isFinalRpcError(rpcErr(-32005, 'limit exceeded'))).toBe(false);
    expect(isFinalRpcError(rpcErr(-32601, 'method not found'))).toBe(false);
    expect(isFinalRpcError(transportErr())).toBe(false);
    expect(isFinalRpcError({ code: 'TIMEOUT' })).toBe(false);
  });
  test('transport errors carry no JSON-RPC answer', () => {
    expect(isTransportError(transportErr())).toBe(true);
    expect(isTransportError({ code: 'TIMEOUT' })).toBe(true);
    expect(isTransportError(rpcErr(-32000, 'nonce too low'))).toBe(false);
  });
  test('writes are not read methods', () => {
    expect(isReadMethod('eth_call')).toBe(true);
    expect(isReadMethod('eth_sendRawTransaction')).toBe(false);
    expect(isReadMethod('eth_sign')).toBe(false);
  });
});

describe('hedgedRace', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('primary wins; backend never called', async () => {
    const fallback = jest.fn();
    const p = hedgedRace({ legs: [() => later(100, 'A'), () => later(300, 'B')], fallback, delayMs: 1500 });
    jest.advanceTimersByTime(100);
    await expect(p).resolves.toBe('A');
    jest.advanceTimersByTime(5000);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('backup wins when faster', async () => {
    const p = hedgedRace({ legs: [() => later(800, 'A'), () => later(200, 'B')], fallback: jest.fn(), delayMs: 1500 });
    jest.advanceTimersByTime(200);
    await expect(p).resolves.toBe('B');
  });

  test('both silent for 1500 ms -> backend called and wins', async () => {
    const fallback = jest.fn(() => later(50, 'BACKEND'));
    const p = hedgedRace({ legs: [never, never], fallback, delayMs: 1500 });
    jest.advanceTimersByTime(1499);
    await flush();
    expect(fallback).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(fallback).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(50);
    await expect(p).resolves.toBe('BACKEND');
  });

  test('a slow RPC still wins against the backend if it answers first', async () => {
    const p = hedgedRace({ legs: [() => later(1600, 'A'), never], fallback: () => later(500, 'BACKEND'), delayMs: 1500 });
    jest.advanceTimersByTime(1600);
    await expect(p).resolves.toBe('A');
  });

  test('both fail early -> backend called before 1500 ms', async () => {
    const fallback = jest.fn(() => Promise.resolve('BACKEND'));
    const p = hedgedRace({
      legs: [() => Promise.reject(transportErr()), () => Promise.reject(transportErr())],
      fallback,
      delayMs: 1500,
      isFinal: isFinalRpcError,
    });
    await expect(p).resolves.toBe('BACKEND');
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('one failure does not trigger the backend while the other leg runs', async () => {
    const fallback = jest.fn(() => Promise.resolve('BACKEND'));
    const p = hedgedRace({
      legs: [() => Promise.reject(transportErr()), () => later(400, 'B')],
      fallback,
      delayMs: 1500,
      isFinal: isFinalRpcError,
    });
    await flush();
    expect(fallback).not.toHaveBeenCalled();
    jest.advanceTimersByTime(400);
    await expect(p).resolves.toBe('B');
  });

  test('a revert ends the race; backend not called', async () => {
    const fallback = jest.fn();
    const revert = rpcErr(3, 'execution reverted');
    const p = hedgedRace({ legs: [() => Promise.reject(revert), never], fallback, delayMs: 1500, isFinal: isFinalRpcError });
    await expect(p).rejects.toBe(revert);
    jest.advanceTimersByTime(5000);
    expect(fallback).not.toHaveBeenCalled();
  });

  test('everything fails -> primary error', async () => {
    const primary = transportErr();
    const p = hedgedRace({
      legs: [() => Promise.reject(primary), () => Promise.reject(transportErr())],
      fallback: () => Promise.reject(transportErr()),
      delayMs: 1500,
      isFinal: isFinalRpcError,
    });
    await expect(p).rejects.toBe(primary);
  });

  test('timer cleared after a win', async () => {
    const p = hedgedRace({ legs: [() => Promise.resolve('A')], fallback: jest.fn(), delayMs: 1500 });
    await expect(p).resolves.toBe('A');
    expect(jest.getTimerCount()).toBe(0);
  });

  test('no backend for the chain -> race is primary vs backup only', async () => {
    const p = hedgedRace({ legs: [never, () => later(3000, 'B')], fallback: null, delayMs: 1500 });
    jest.advanceTimersByTime(3000);
    await expect(p).resolves.toBe('B');
  });
});

describe('HedgedJsonRpcProvider', () => {
  const base = ethers.providers.StaticJsonRpcProvider.prototype;
  let calls;
  let sendSpy;

  beforeEach(() => {
    calls = [];
    backendRpcSend.mockReset();
    sendSpy = jest.spyOn(base, 'send');
  });
  afterEach(() => sendSpy.mockRestore());

  const make = (opts = {}) =>
    new HedgedJsonRpcProvider({ urls: ['https://a.test', 'https://b.test'], chainId: 1, backendChain: 'eth', ...opts });

  test('flag off: only the primary URL, like a plain JsonRpcProvider', async () => {
    sendSpy.mockImplementation(function (method) {
      calls.push([this.connection.url, method]);
      return Promise.resolve('0x1');
    });
    await make({ enabled: false }).send('eth_blockNumber', []);
    expect(calls).toEqual([['https://a.test', 'eth_blockNumber']]);
    expect(backendRpcSend).not.toHaveBeenCalled();
  });

  test('read: primary and backup both asked', async () => {
    sendSpy.mockImplementation(function (method) {
      calls.push(this.connection.url);
      return Promise.resolve('0x5');
    });
    await expect(make().send('eth_getBalance', ['0xabc', 'latest'])).resolves.toBe('0x5');
    expect(calls.sort()).toEqual(['https://a.test', 'https://b.test']);
  });

  test('read: both RPCs down -> backend answer with chain and chainId', async () => {
    sendSpy.mockImplementation(() => Promise.reject(transportErr()));
    backendRpcSend.mockResolvedValue('0x9');
    await expect(make().send('eth_gasPrice', [])).resolves.toBe('0x9');
    expect(backendRpcSend).toHaveBeenCalledWith({ chain: 'eth', chainId: 1, method: 'eth_gasPrice', params: [] });
  });

  test('write is never raced and never sent to the backend', async () => {
    sendSpy.mockImplementation(function (method) {
      calls.push(this.connection.url);
      return Promise.resolve('0xhash');
    });
    await make().send('eth_sendRawTransaction', ['0xsigned']);
    expect(calls).toEqual(['https://a.test']);
    expect(backendRpcSend).not.toHaveBeenCalled();
  });

  test('write: next URL only after a transport error', async () => {
    sendSpy.mockImplementation(function () {
      calls.push(this.connection.url);
      return this.connection.url === 'https://a.test' ? Promise.reject(transportErr()) : Promise.resolve('0xhash');
    });
    await expect(make().send('eth_sendRawTransaction', ['0xsigned'])).resolves.toBe('0xhash');
    expect(calls).toEqual(['https://a.test', 'https://b.test']);
  });

  test('write: a JSON-RPC rejection is returned, not retried elsewhere', async () => {
    const nonce = rpcErr(-32000, 'nonce too low');
    sendSpy.mockImplementation(function () {
      calls.push(this.connection.url);
      return Promise.reject(nonce);
    });
    await expect(make().send('eth_sendRawTransaction', ['0xsigned'])).rejects.toBe(nonce);
    expect(calls).toEqual(['https://a.test']);
  });
});
