// Deposit from Stellar USDC into the user's Perps (Aster) account, in one Stellar signature:
//   SwiftExRouterStellar.bridge_to_aster(user, amount, evm_user, max_fee, max_fee_bps, max_relay_fee)
// The router takes the SwiftEx fee, burns the rest through Circle CCTP (Stellar 27 -> Arbitrum 3)
// to our AsterDepositor, and puts abi.encode(evm_user, maxRelayFee) in the hook. On Arbitrum the
// SwiftEx relayer calls AsterDepositor.receiveAndDepositToAster(message, attestation, relayFee),
// which deposits into Aster for evm_user (relayFee <= the user's signed max).
// Units: Stellar USDC has 7 decimals ("stroops"); CCTP / Arbitrum USDC 6. All math is BigInt.
// Never log keys, signatures or signed XDR.
import * as StellarSdk from "@stellar/stellar-sdk/axios";
import { ethers } from "ethers";
import { getEarnEnvironment } from "../../earn/config";
import { PERPS_STELLAR, PERPS_STELLAR_FUNDS_ENABLED } from "../config";
import { PERPS_NETWORK } from "../network";

const S = PERPS_STELLAR;
const DEC = S.usdcDecimals; // 7
const SCALE = 10n ** BigInt(DEC);
const BASE_RESERVE_XLM = "0.5";
const TX_TIMEOUT_SEC = 300;
const BASE_FEE = "100000"; // stroops, inclusion fee ceiling (same as the Earn flow)

// Stellar funds only on mainnet builds, and only while the dev flag is on.
export const isStellarFundsOn = () => !!PERPS_STELLAR_FUNDS_ENABLED && !PERPS_NETWORK.isTestnet && getEarnEnvironment().network === "mainnet";

// ------------------------------------------------------------------ units
// "1.5" -> 15000000n (7 dec). null for anything that is not a plain non-negative decimal or has
// more decimals than allowed.
export const toStroops = (v, decimals = DEC) => {
  const s = String(v === null || v === undefined ? "" : v).trim();
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
};

export const fromStroops = (v, decimals = DEC) => {
  const n = BigInt(v);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const sc = 10n ** BigInt(decimals);
  const frac = (a % sc).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${(a / sc).toString()}${frac ? `.${frac}` : ""}`;
};

// ------------------------------------------------------------------ quote (mirrors the router)
// Router split_amount: fee = amount * bps / 10000; net = amount - fee, rounded DOWN to a multiple
// of 10 (CCTP precision), the dust goes to the fee. Circle's max_fee is paid out of the fee.
// The relayer keeps at most maxRelayFee on Arbitrum, so Perps receives between net - maxRelay
// and net (6-dec USDC).
export const splitAmount = (amount, feeBps) => {
  const fee = (amount * BigInt(feeBps)) / 10000n;
  const net = amount - fee;
  const dust = ((net % 10n) + 10n) % 10n;
  return { fee: fee + dust, net: net - dust };
};

export const quoteStellarDeposit = ({ amount, feeBps = S.feeBps, maxRelayFee = S.maxRelayFee, circleMaxFee = S.circleMaxFee }) => {
  const amountStroops = typeof amount === "bigint" ? amount : toStroops(amount);
  const maxRelayStroops = toStroops(maxRelayFee);
  const maxFeeStroops = toStroops(circleMaxFee);
  if (amountStroops === null || maxRelayStroops === null || maxFeeStroops === null) return null;
  const { fee, net } = splitAmount(amountStroops, feeBps);
  const minReceive = net - maxRelayStroops;
  return {
    amountStroops,
    feeBps,
    feeStroops: fee,
    netStroops: net, // burned to Arbitrum (+ max_fee, 0 here)
    maxFeeStroops,
    maxRelayStroops,
    // Display values (USDC strings).
    amount: fromStroops(amountStroops),
    fee: fromStroops(fee),
    net: fromStroops(net),
    maxRelayFee: fromStroops(maxRelayStroops),
    circleFee: fromStroops(maxFeeStroops),
    receiveMin: fromStroops(minReceive > 0n ? minReceive : 0n),
    receiveMax: fromStroops(net),
  };
};

// ------------------------------------------------------------------ arguments
export const evmUserBytes = (evmAddress) => Buffer.from(ethers.utils.arrayify(ethers.utils.getAddress(evmAddress)));

// abi.encode(address user, uint256 maxRelayFee6) — exactly what the router puts in the hook.
export const expectedAsterHook = (evmAddress, maxRelayStroops) =>
  ethers.utils.defaultAbiCoder.encode(["address", "uint256"], [ethers.utils.getAddress(evmAddress), (BigInt(maxRelayStroops) / 10n).toString()]);

export const validateBridgeParams = ({ stellarUser, amountStroops, evmUser, maxFeeStroops, maxRelayStroops }) => {
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(String(stellarUser || ""))) return "No Stellar wallet address";
  if (!evmUser || !ethers.utils.isAddress(evmUser) || /^0x0{40}$/i.test(evmUser)) return "No Perps (EVM) address";
  if (typeof amountStroops !== "bigint" || amountStroops <= 0n) return "Enter an amount";
  if (maxFeeStroops < 0n || maxFeeStroops % 10n !== 0n) return "Invalid Circle fee";
  if (maxRelayStroops < 0n || maxRelayStroops % 10n !== 0n) return "Invalid relay fee";
  return null;
};

// The 6 contract arguments, in order, as ScVals.
export const buildBridgeArgs = ({ stellarUser, amountStroops, evmUser, maxFeeStroops, maxFeeBps, maxRelayStroops }) => {
  const bad = validateBridgeParams({ stellarUser, amountStroops, evmUser, maxFeeStroops, maxRelayStroops });
  if (bad) throw new Error(bad);
  return [
    new StellarSdk.Address(stellarUser).toScVal(),
    StellarSdk.nativeToScVal(amountStroops, { type: "i128" }),
    StellarSdk.xdr.ScVal.scvBytes(evmUserBytes(evmUser)), // BytesN<20>
    StellarSdk.nativeToScVal(maxFeeStroops, { type: "i128" }),
    StellarSdk.nativeToScVal(Number(maxFeeBps), { type: "u32" }),
    StellarSdk.nativeToScVal(maxRelayStroops, { type: "i128" }),
  ];
};

// Unprepared invoke tx (source = the user's account, which also authorises the call).
export const buildBridgeTx = ({ account, networkPassphrase, router = S.router, quote, stellarUser, evmUser }) =>
  new StellarSdk.TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(
      new StellarSdk.Contract(router).call(
        "bridge_to_aster",
        ...buildBridgeArgs({
          stellarUser,
          amountStroops: quote.amountStroops,
          evmUser,
          maxFeeStroops: quote.maxFeeStroops,
          maxFeeBps: S.feeBps, // the most the user accepts; the router refuses if its fee is higher
          maxRelayStroops: quote.maxRelayStroops,
        })
      )
    )
    .setTimeout(TX_TIMEOUT_SEC)
    .build();

// ------------------------------------------------------------------ wallet state (Horizon)
// Same numbers the wallet uses: USDC = balance - selling liabilities; free XLM = balance - reserve
// ((2 + subentries + sponsoring - sponsored) * 0.5) - selling liabilities.
export const stellarFundsFromAccount = (acc) => {
  if (!acc) return { exists: false, hasTrustline: false, usdc: "0", xlmFree: "0" };
  const bals = acc.balances || [];
  const usdcLine = bals.find((b) => b.asset_code === S.usdcCode && b.asset_issuer === S.usdcIssuer);
  const nat = bals.find((b) => b.asset_type === "native");
  const st = (x) => toStroops(String(x || "0")) || 0n;
  const usdc = usdcLine ? st(usdcLine.balance) - st(usdcLine.selling_liabilities) : 0n;
  const entries = BigInt(2 + Number(acc.subentry_count || 0) + Number(acc.num_sponsoring || 0) - Number(acc.num_sponsored || 0));
  const reserve = entries * st(BASE_RESERVE_XLM);
  const xlmFree = nat ? st(nat.balance) - reserve - st(nat.selling_liabilities) : 0n;
  return {
    exists: true,
    hasTrustline: !!usdcLine,
    usdc: fromStroops(usdc > 0n ? usdc : 0n),
    usdcStroops: usdc > 0n ? usdc : 0n,
    xlmFree: fromStroops(xlmFree > 0n ? xlmFree : 0n),
    xlmFreeStroops: xlmFree > 0n ? xlmFree : 0n,
    usdcLimitStroops: usdcLine ? st(usdcLine.limit) : 0n,
  };
};

const horizon = () => new StellarSdk.Horizon.Server(getEarnEnvironment().horizonUrl);

export const loadStellarFunds = async (stellarUser) => {
  try {
    const acc = await horizon().loadAccount(stellarUser);
    return stellarFundsFromAccount(acc);
  } catch (e) {
    const status = e && e.response && e.response.status;
    if (status === 404 || (e && e.name === "NotFoundError")) return stellarFundsFromAccount(null);
    throw e;
  }
};

// Add-USDC trustline tx (same operation as the wallet's Assets screen: changeTrust, default limit).
// Built only; the caller decides whether to sign + submit (this build: never, simulate-only).
export const buildUsdcTrustlineTx = async (stellarUser) => {
  const acc = await horizon().loadAccount(stellarUser);
  const tx = new StellarSdk.TransactionBuilder(acc, { fee: StellarSdk.BASE_FEE, networkPassphrase: getEarnEnvironment().networkPassphrase })
    .addOperation(StellarSdk.Operation.changeTrust({ asset: new StellarSdk.Asset(S.usdcCode, S.usdcIssuer) }))
    .setTimeout(60)
    .build();
  return { xdr: tx.toXDR(), feeXlmStroops: BigInt(tx.fee) };
};

// ------------------------------------------------------------------ Soroban RPC
let rpcServer = null;
const rpc = () => {
  if (!rpcServer) {
    const { rpcUrl } = getEarnEnvironment();
    if (!rpcUrl) throw new Error("Soroban RPC URL missing");
    rpcServer = new StellarSdk.rpc.Server(rpcUrl);
  }
  return rpcServer;
};
export const __setRpcForTests = (r) => {
  rpcServer = r;
};
const net = () => getEarnEnvironment().networkPassphrase;

const simulateRead = async (method, source) => {
  const tx = new StellarSdk.TransactionBuilder(new StellarSdk.Account(source, "0"), { fee: "100", networkPassphrase: net() })
    .addOperation(new StellarSdk.Contract(S.router).call(method))
    .setTimeout(30)
    .build();
  const sim = await rpc().simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationSuccess(sim) && sim.result) return StellarSdk.scValToNative(sim.result.retval);
  throw new Error((sim && sim.error) || `Router read failed: ${method}`);
};

// { paused, feeBps, minStroops, asterRoute } — live router config (read-only simulations).
export const readRouterState = async (source) => {
  const [paused, feeBps, minAmount, route] = await Promise.all([
    simulateRead("paused", source),
    simulateRead("fee_bps", source),
    simulateRead("min_amount", source),
    simulateRead("aster_route", source),
  ]);
  return {
    paused: !!paused,
    feeBps: Number(feeBps),
    minStroops: BigInt(minAmount),
    asterRoute: route ? { depositor: `0x${Buffer.from(route[0]).toString("hex").slice(24)}`, domain: Number(route[1]) } : null,
  };
};

// ------------------------------------------------------------------ checks before signing
// funds: stellarFundsFromAccount; router: readRouterState (or null if unknown); quote; feeXlm optional.
// Returns null (OK) or the user-facing reason.
export const precheckStellarDeposit = ({ funds, router, quote, feeXlmStroops = null }) => {
  if (!funds || !funds.exists) return "Your Stellar wallet isn't activated yet. Add some XLM to it first.";
  if (!funds.hasTrustline) return "Your Stellar wallet has no USDC yet (USDC isn't added). Add USDC to it first.";
  if (!quote) return "Enter a valid amount (up to 7 decimals).";
  if (router && router.paused) return "Stellar deposits are paused right now. Try again later.";
  if (router && router.asterRoute === null) return "Stellar deposits aren't set up yet. Try again later.";
  if (router && router.asterRoute && (router.asterRoute.domain !== S.destinationDomain || router.asterRoute.depositor.toLowerCase() !== S.asterDepositor.toLowerCase()))
    return "Stellar deposit route changed. Update the app before depositing.";
  if (router && router.feeBps > S.feeBps) return `The SwiftEx fee changed to ${router.feeBps / 100}%. Update the app before depositing.`;
  const minStroops = router ? router.minStroops : toStroops(S.minAmount);
  if (quote.amountStroops < minStroops) return `Minimum deposit is ${fromStroops(minStroops)} USDC.`;
  if (quote.amountStroops > funds.usdcStroops) return `More than your Stellar USDC (${funds.usdc}).`;
  if (quote.netStroops - quote.maxRelayStroops <= 0n) return "Amount is too small to cover the fees.";
  const needXlm = feeXlmStroops !== null && feeXlmStroops !== undefined ? BigInt(feeXlmStroops) : toStroops(S.minXlmForFees);
  if (funds.xlmFreeStroops < needXlm) return `Not enough XLM for the network fee (need ~${fromStroops(needXlm)} XLM free, you have ${funds.xlmFree}).`;
  return null;
};

// ------------------------------------------------------------------ errors
const CONTRACT_ERRORS = {
  4: "Stellar deposits are paused right now. Try again later.",
  5: "Amount is below the minimum deposit.",
  6: "The SwiftEx fee is misconfigured. Try again later.",
  7: "Amount is too small.",
  11: "The SwiftEx fee changed. Update the app before depositing.",
  14: "Circle fee too high. Try again later.",
  15: "Invalid amount precision.",
  17: "Stellar deposits aren't set up yet. Try again later.",
  18: "Invalid relay fee.",
};
export const friendlyStellarError = (err) => {
  const m = String((err && err.message) || err || "");
  if (/cancel|reject|denied|USER_CANCEL|authentication/i.test(m)) return "You cancelled. Nothing was sent.";
  const c = m.match(/Error\(Contract, #(\d+)\)/);
  if (c) {
    const code = Number(c[1]);
    // Router errors come first; the USDC token contract's own errors (#10 balance, #13 trustline).
    if (/token|balance|trustline/i.test(m) && code === 10) return "Not enough USDC in your Stellar wallet.";
    if (/trustline/i.test(m) || code === 13) return "Your Stellar wallet has no USDC trustline.";
    return CONTRACT_ERRORS[code] || `The router refused the deposit (error ${code}).`;
  }
  if (/insufficient|tx_insufficient_fee|tx_insufficient_balance/i.test(m)) return "Not enough XLM for the network fee.";
  if (/timeout|network|fetch|ECONN|503|502/i.test(m)) return "Couldn't reach the Stellar network. Check your connection and try again.";
  return "The Stellar deposit couldn't be prepared. Try again.";
};

// ------------------------------------------------------------------ build / simulate / sign / submit
// Build + simulate (prepareTransaction = simulateTransaction + assemble). Nothing is signed or sent.
// Resolves { ok, error, xdr, feeXlmStroops, burnStroops, quote, validUntil }.
export const prepareStellarDeposit = async ({ stellarUser, evmUser, quote }) => {
  try {
    const account = await rpc().getAccount(stellarUser);
    const raw = buildBridgeTx({ account, networkPassphrase: net(), quote, stellarUser, evmUser });
    const sim = await rpc().simulateTransaction(raw);
    if (!StellarSdk.rpc.Api.isSimulationSuccess(sim)) return { ok: false, error: friendlyStellarError(sim && sim.error) };
    const burnStroops = sim.result ? BigInt(StellarSdk.scValToNative(sim.result.retval)) : null;
    const prepared = StellarSdk.rpc.assembleTransaction(raw, sim).build();
    const maxTime = prepared.timeBounds ? Number(prepared.timeBounds.maxTime) * 1000 : null;
    return { ok: true, xdr: prepared.toXDR(), feeXlmStroops: BigInt(prepared.fee), burnStroops, quote, validUntil: maxTime };
  } catch (e) {
    return { ok: false, error: friendlyStellarError(e) };
  }
};

// The tx hash is known before sending (so a relaunch can always find the tx, or prove it never ran).
// SDK v17 returns a Uint8Array here (its toString("hex") is NOT hex), so go through Buffer.
export const stellarTxHash = (xdrStr) => Buffer.from(StellarSdk.TransactionBuilder.fromXDR(xdrStr, net()).hash()).toString("hex");

// Sign with the wallet's Stellar key (app signer, PIN/biometric). Returns the signed XDR (never log it).
// earn/service (and the native signer behind it) is loaded lazily so this module stays importable
// by the deposit tracker and tests without native modules.
const earnService = () => require("../../earn/service");
export const signStellarDeposit = (xdrStr) => earnService().signXdr(xdrStr);

// Re-simulate the SIGNED tx (free, not submitted): proves the exact bytes the user signed are valid.
export const simulateSignedDeposit = async (signedXdr) => {
  try {
    const tx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, net());
    const sim = await rpc().simulateTransaction(tx);
    if (!StellarSdk.rpc.Api.isSimulationSuccess(sim)) return { ok: false, error: friendlyStellarError(sim && sim.error) };
    return { ok: true, burnStroops: sim.result ? BigInt(StellarSdk.scValToNative(sim.result.retval)) : null };
  } catch (e) {
    return { ok: false, error: friendlyStellarError(e) };
  }
};

// Submit the signed tx (Soroban RPC sendTransaction). Resolves the tx hash or throws.
export const submitStellarDeposit = (signedXdr) => earnService().submitSigned(signedXdr);

// One status read: 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'ERROR'.
export const getStellarTxStatus = async (hash) => {
  try {
    const res = await rpc().getTransaction(hash);
    return (res && res.status) || "ERROR";
  } catch (e) {
    return "ERROR";
  }
};

// ------------------------------------------------------------------ Circle attestation (Iris)
// GET /v2/messages/27?transactionHash=<hash>
// -> 'complete' (+ message, attestation) | 'pending' | 'error'. 404 = not indexed yet = pending.
export const fetchIrisMessage = async (txHash, fetchFn = fetch) => {
  try {
    const res = await fetchFn(`${S.irisBase}/v2/messages/${S.sourceDomain}?transactionHash=${encodeURIComponent(txHash)}`);
    if (res.status === 404) return { state: "pending" };
    if (!res.ok) return { state: "error", status: res.status };
    const body = await res.json();
    const m = body && Array.isArray(body.messages) ? body.messages[0] : null;
    if (!m) return { state: "pending" };
    if (m.status === "complete" && m.attestation && m.attestation !== "PENDING") {
      return { state: "complete", message: m.message, attestation: m.attestation, eventNonce: m.eventNonce || null };
    }
    return { state: "pending" };
  } catch (e) {
    return { state: "error" };
  }
};

// Poll Iris until complete or timeout. Resolves { state: 'complete', ... } | { state: 'timeout' }.
export const pollIris = async (txHash, { fetchFn = fetch, intervalMs = S.irisPollMs, timeoutMs = S.irisTimeoutMs, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), isStopped = () => false } = {}) => {
  const end = now() + timeoutMs;
  let delay = intervalMs;
  for (;;) {
    if (isStopped()) return { state: "stopped" };
    // eslint-disable-next-line no-await-in-loop
    const r = await fetchIrisMessage(txHash, fetchFn);
    if (r.state === "complete") return r;
    delay = r.state === "error" ? Math.min(delay * 2, 60000) : intervalMs;
    if (now() + delay > end) return { state: "timeout" };
    // eslint-disable-next-line no-await-in-loop
    await sleep(delay);
  }
};

export const stellarTxUrl = (hash) => `${S.stellarExpert}/tx/${hash}`;
export const STELLAR_SCALE = SCALE;
