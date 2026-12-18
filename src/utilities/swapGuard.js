// Client-side checks on swap transactions/orders built by the SwiftEx backend.
// Goal: even if the backend (or its responses) is compromised, the app only signs
// something that (a) targets a known contract, (b) moves at most the amount the user
// typed, and (c) pays out to the user's own wallet where that can be checked.
//
// Keep these allowlists in sync with the contracts the backend actually uses.
// A swap that targets anything else is REFUSED (fail closed).
import { ethers } from 'ethers';
import { providerForChain } from './hedgedRpc';
import { parseQuantity, assertReasonableFee } from './signingReview';
import { assertFusionFeeOrder, isFusionSettlement } from './fusionCheck';
import { decodeExtension, decodeFusionExtension } from './fusionExtension';

const lc = (a) => String(a ?? '').toLowerCase();
const ZERO = '0x0000000000000000000000000000000000000000';

// 1inch Limit Order Protocol v4 / Aggregation Router v6 (same address on these EVM chains).
export const ONEINCH_LOP = '0x111111125421ca6dc452d289314280a0f8842a65';
export const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';

// Uniswap routers by chainId. VERIFY against backend /v1/swap output before release.
const UNISWAP_ROUTERS = {
  1: ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad', '0x66a9893cc07d91d95644aedd05d03f95e1dba8af'],
  10: ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad'],
  56: ['0xb971ef87ede563556b2ed4b1c0b0019111dd85d2', '0x4dae2f939acf50408e13d58534ff8c2776d45265'],
  137: ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad'],
  8453: ['0x2626664c2603336e57b271c5c0b26f421741e481', '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad'],
  42161: ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad'],
  43114: ['0xbb00ff08d01d300023c629e8fffffcb65a5a578ce', '0x4dae2f939acf50408e13d58534ff8c2776d45265'],
};

// 1inch native-order contract: takes the native coin, wraps it and creates a Limit Order
// Protocol order (on-chain the order's maker is a per-order contract it deploys).
// Same address on all these chains; bytecode embeds ONEINCH_LOP. Checked against real
// deposits on Ethereum on 2026-11-19 (__tests__/fixtures/nativeOrderDeposits.json).
const ONEINCH_NATIVE_ORDER = '0xe12e0f117d23a5ccc57f8935cd8c4e80cd91ff01';
export const NATIVE_ORDER_CONTRACTS = Object.fromEntries(
  [1, 10, 56, 137, 8453, 42161, 43114].map((id) => [id, [ONEINCH_NATIVE_ORDER]])
);
// Deposit call: selector + one ABI-encoded Order struct (8 words), nothing else.
const NATIVE_ORDER_SELECTOR = '0x8c72b608';
const ORDER_TUPLE = 'tuple(uint256 salt,address maker,address receiver,address makerAsset,'
  + 'address takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)';

// Wrapped native token that 1inch Fusion orders buy when the user asks for the native coin
// (from @1inch/fusion-sdk CHAIN_TO_WRAPPER).
export const WRAPPED_NATIVE = {
  1: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  10: '0x4200000000000000000000000000000000000006',
  56: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  137: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  8453: '0x4200000000000000000000000000000000000006',
  42161: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
  43114: '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7',
};
const UNWRAP_WETH_FLAG = 1n << 247n;
const USE_PERMIT2_FLAG = 1n << 248n;
const UINT160_MAX = (1n << 160n) - 1n;
const isNativePlaceholder = (a) => [ZERO, '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'].includes(lc(a));

const routersFor = (chainId) => (UNISWAP_ROUTERS[Number(chainId)] || []);
const trustedSpenders = (chainId) => [...routersFor(chainId), PERMIT2, ONEINCH_LOP];

const APPROVE_IFACE = new ethers.utils.Interface(['function approve(address spender, uint256 amount)']);
const APPROVE_SELECTOR = APPROVE_IFACE.getSighash('approve');

const fail = (msg) => { throw new Error(`Swap blocked: ${msg}`); };

/**
 * Validate the transactions returned by POST /v1/swap before signing.
 * @returns the chainId to sign with (always the token's chain, never the backend's).
 */
export const assertUniswapTxs = (rawTxs, { wallet, fromToken, amountWei, isNative }) => {
  const chainId = Number(fromToken.chainId);
  if (!Number.isInteger(chainId) || chainId <= 0) fail('unknown chain');
  if (!Array.isArray(rawTxs) || rawTxs.length === 0 || rawTxs.length > 2) fail('unexpected number of transactions');
  const amount = ethers.BigNumber.from(amountWei);
  const routers = routersFor(chainId);
  if (routers.length === 0) fail(`no trusted router for chain ${chainId}`);

  rawTxs.forEach((tx, i) => {
    const isLast = i === rawTxs.length - 1;
    if (tx.chainId !== undefined && tx.chainId !== null && Number(tx.chainId) !== chainId) fail('wrong chain');
    if (tx.from && lc(tx.from) !== lc(wallet)) fail('wrong sender');
    if (!ethers.utils.isAddress(tx.to)) fail('invalid target');
    const value = parseQuantity(tx.value?.toString?.() ?? tx.value, 'value');
    const data = tx.data || '0x';

    if (!isLast) {
      // Only an exact-or-smaller ERC-20 approval of the input token to a trusted spender.
      if (isNative) fail('unexpected approval for a native-coin swap');
      if (lc(tx.to) !== lc(fromToken.address)) fail('approval targets a different token');
      if (!value.isZero()) fail('approval sends coins');
      if (data.slice(0, 10).toLowerCase() !== APPROVE_SELECTOR) fail('first transaction is not an approval');
      const [spender, approveAmount] = APPROVE_IFACE.decodeFunctionData('approve', data);
      if (!trustedSpenders(chainId).includes(lc(spender))) fail(`untrusted spender ${spender}`);
      if (approveAmount.gt(amount)) fail('approval is larger than the swap amount');
      return;
    }

    // The swap itself.
    if (!routers.includes(lc(tx.to))) fail(`untrusted router ${tx.to}`);
    if (isNative) {
      if (!value.eq(amount)) fail('swap sends a different amount than you entered');
    } else if (!value.isZero()) {
      fail('token swap also sends coins');
    }
  });
  return chainId;
};

export const assertSwapFees = async (rawTxs, rpcUrl, chainConfig) => {
  const provider = chainConfig ? providerForChain(chainConfig, rpcUrl) : new ethers.providers.JsonRpcProvider(rpcUrl);
  const networkGasPrice = await provider.getGasPrice();
  for (const tx of rawTxs) {
    assertReasonableFee({
      gasLimit: parseQuantity(tx.gasLimit?.toString?.() ?? tx.gasLimit ?? 0, 'gasLimit'),
      gasPrice: tx.gasPrice != null ? parseQuantity(tx.gasPrice.toString(), 'gasPrice') : undefined,
      maxFeePerGas: tx.maxFeePerGas != null ? parseQuantity(tx.maxFeePerGas.toString(), 'maxFeePerGas') : undefined,
    }, networkGasPrice);
  }
};

/**
 * Validate a 1inch (Fusion / Fusion+) order before signing it.
 * minTakingAmount: the minimum the user was shown on the confirm screen (same-chain only).
 * extension: the order extension hex that will be submitted with the order (needed when
 *   1inch adds a fee and the receiver is its settlement contract).
 * permit2: { makerPermit } when the app asked for a Permit2 order (fusionPermit2Flow.js): the
 *   order must use Permit2 and carry exactly that makerPermit ('0x' = none). Same-chain only.
 * eip2612: { makerPermit } when the app signed an EIP-2612 permit (gasless, fusionEip2612.js):
 *   the order must not use Permit2 and must carry exactly that makerPermit. Same-chain only.
 */
export const assertFusionOrder = (typedData, {
  wallet, fromToken, toToken, amountWei, chainId, crossChain, minTakingAmount, skipContractCheck, extension,
  permit2, eip2612,
}) => {
  if (permit2 && eip2612) fail('order cannot use two permits');
  if (!typedData?.message || !typedData?.domain) fail('malformed order');
  const { domain, message: m, primaryType } = typedData;
  if (primaryType !== 'Order') fail(`unexpected order type ${primaryType}`);
  if (!skipContractCheck && lc(domain.verifyingContract) !== ONEINCH_LOP) fail('order is for an unknown contract');
  if (domain.chainId !== undefined && Number(domain.chainId) !== Number(chainId)) fail('order is for another chain');
  if (lc(m.maker) !== lc(wallet)) fail('order maker is not your wallet');
  if (lc(m.makerAsset) !== lc(fromToken.address)) fail('order sells a different token');
  if (!ethers.BigNumber.from(m.makingAmount).eq(ethers.BigNumber.from(amountWei))) {
    fail('order sells a different amount than you entered');
  }
  if (!crossChain) {
    // Buying the native coin: 1inch orders buy the wrapped token and must set UNWRAP_WETH
    // so the user receives the coin itself.
    const buysNative = isNativePlaceholder(toToken.address);
    if (buysNative) {
      const wrapped = WRAPPED_NATIVE[Number(chainId)];
      if (!wrapped || lc(m.takerAsset) !== wrapped) fail('order buys a different token');
      if (!(BigInt(String(m.makerTraits)) & UNWRAP_WETH_FLAG)) fail('order would pay a wrapped token instead of the coin');
    } else if (lc(m.takerAsset) !== lc(toToken.address)) {
      fail('order buys a different token');
    }
    if (minTakingAmount != null && ethers.BigNumber.from(m.takingAmount).lt(ethers.BigNumber.from(minTakingAmount))) {
      fail('order returns less than the quoted minimum');
    }
    if (m.receiver && lc(m.receiver) !== ZERO && lc(m.receiver) !== lc(wallet)) {
      // Fee-bearing order: receiver is 1inch's settlement contract, which forwards to the
      // recipient in the extension. Accepted only under the rules in fusionCheck.js.
      assertFusionFeeOrder(m, extension, { wallet, chainId, minTakingAmount, unwrapNative: buysNative, permit2, eip2612 });
    } else if (permit2) {
      assertPermit2NoFeeOrder(m, extension, permit2);
    } else if (eip2612) {
      assertEip2612NoFeeOrder(m, extension, eip2612);
    }
  } else if (permit2) {
    fail('Permit2 is for same-chain swaps only');
  } else if (eip2612) {
    fail('Permit is for same-chain swaps only');
  }
};

const assertEip2612NoFeeOrder = (m, extension, eip2612) => {
  if (BigInt(String(m.makerTraits)) & USE_PERMIT2_FLAG) fail('order uses an unexpected permit');
  if (typeof extension !== 'string' || extension.length <= 2) fail('order is missing its permit');
  let hash;
  try { hash = BigInt(ethers.utils.keccak256(extension)); } catch (e) { fail('malformed order extension'); }
  if ((BigInt(String(m.salt)) & UINT160_MAX) !== (hash & UINT160_MAX)) {
    fail('order extension does not match the signed order');
  }
  let makerPermit;
  try { ({ makerPermit } = decodeExtension(extension)); } catch (e) { fail('malformed order extension'); }
  if (lc(makerPermit) !== lc(eip2612.makerPermit)) fail('order has an unexpected permit');
};

const assertPermit2NoFeeOrder = (m, extension, permit2) => {
  if (!(BigInt(String(m.makerTraits)) & USE_PERMIT2_FLAG)) fail('order does not use Permit2');
  const hasExt = typeof extension === 'string' && extension.length > 2;
  let makerPermit = '0x';
  if (hasExt) {
    try { ({ makerPermit } = decodeExtension(extension)); } catch (e) { fail('malformed order extension'); }
  }
  if (lc(makerPermit) !== lc(permit2.makerPermit)) fail('order has an unexpected permit');
};

/**
 * Decode the order inside a native-order deposit (format only, no policy checks).
 * Used to show the user the order's real amounts; assertNativeOrderTx does the checks.
 */
export const readNativeOrder = (tx) => {
  const data = String(tx?.data ?? '').toLowerCase();
  if (data.slice(0, 10) !== NATIVE_ORDER_SELECTOR || data.length !== 10 + 256 * 2) fail('malformed deposit');
  let o;
  try { [o] = ethers.utils.defaultAbiCoder.decode([ORDER_TUPLE], `0x${data.slice(10)}`); } catch (e) { fail('malformed deposit'); }
  return { takingAmount: o.takingAmount.toString(), makingAmount: o.makingAmount.toString(), takerAsset: lc(o.takerAsset) };
};

/**
 * Validate the deposit tx for a native-coin 1inch order, including the order it creates.
 * Same-chain: also checks the token bought, the minimum and who gets paid.
 * minTakingAmount: the minimum shown to the user (same-chain only).
 * extension: the order extension; required when 1inch takes a fee (receiver = its
 *   settlement contract).
 * allowMissingExtension: run every other check and return { ...order, needsExtension: true }
 *   instead of failing when a fee order's extension isn't available yet. The caller must
 *   fetch the extension and call again without this flag before depositing.
 */
export const assertNativeOrderTx = (tx, {
  chainId, amountWei, wallet, toToken, crossChain = false, minTakingAmount, extension,
  allowMissingExtension = false,
}) => {
  const allowed = (NATIVE_ORDER_CONTRACTS[Number(chainId)] || []).map(lc);
  if (!tx || !ethers.utils.isAddress(tx.to)) fail('invalid target');
  if (!allowed.includes(lc(tx.to))) fail(`untrusted contract ${tx.to}`);
  const value = parseQuantity(String(tx.value ?? '0'), 'value');
  if (!value.eq(ethers.BigNumber.from(amountWei))) fail('deposit is a different amount than you entered');

  const data = String(tx.data ?? '').toLowerCase();
  if (data.slice(0, 10) !== NATIVE_ORDER_SELECTOR) fail('deposit calls an unexpected function');
  if (data.length !== 10 + 256 * 2) fail('malformed deposit');
  let o;
  try { [o] = ethers.utils.defaultAbiCoder.decode([ORDER_TUPLE], `0x${data.slice(10)}`); } catch (e) { fail('malformed deposit'); }
  const m = {
    salt: o.salt.toString(),
    maker: lc(o.maker),
    receiver: lc(o.receiver),
    makerAsset: lc(o.makerAsset),
    takerAsset: lc(o.takerAsset),
    makingAmount: o.makingAmount.toString(),
    takingAmount: o.takingAmount.toString(),
    makerTraits: o.makerTraits.toString(),
  };

  if (!wallet || m.maker !== lc(wallet)) fail('order maker is not your wallet');
  const wrapped = WRAPPED_NATIVE[Number(chainId)];
  if (!wrapped || m.makerAsset !== wrapped) fail('order sells a different token');
  if (!o.makingAmount.eq(value)) fail('order sells a different amount than you entered');
  if (crossChain) return m;

  if (!toToken || isNativePlaceholder(toToken.address)) fail('order buys a different token');
  if (m.takerAsset !== lc(toToken.address)) fail('order buys a different token');
  if (minTakingAmount == null) fail('missing quoted minimum');
  if (o.takingAmount.lt(ethers.BigNumber.from(minTakingAmount))) fail('order returns less than the quoted minimum');

  // On-chain the order's maker is the per-order contract, so payment must name the
  // wallet explicitly: either as receiver, or as the extension's custom receiver.
  if (m.receiver === lc(wallet)) return m;
  if (m.receiver === ZERO) fail('order pays someone else');
  if (allowMissingExtension && (typeof extension !== 'string' || extension.length <= 2)) {
    if (!isFusionSettlement(m.receiver, chainId)) fail('order pays someone else');
    return { ...m, needsExtension: true };
  }
  assertFusionFeeOrder(m, extension, { wallet, chainId, minTakingAmount });
  if (lc(decodeFusionExtension(extension).customReceiver) !== lc(wallet)) fail('order pays someone else');
  return m;
};
