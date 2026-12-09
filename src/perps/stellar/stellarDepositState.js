// Stellar -> Perps deposit progress, as fields on the depositTracker record (source: "stellar"):
//   Submitted on Stellar -> Circle attested -> Waiting for SwiftEx relayer -> Credited in Perps.
// Pure functions only (tested); depositTracker does the I/O and persistence (AsyncStorage, no secrets:
// amounts, addresses, the public tx hash, times).
import { PERPS_STELLAR } from "../config";

const S = PERPS_STELLAR;
const NOT_FOUND_GRACE_MS = 60 * 1000; // after the tx's own expiry, NOT_FOUND = it never ran

// quote: quoteStellarDeposit(); prep: prepareStellarDeposit() result (validUntil); hash known before sending.
export const newStellarRecord = ({ user, stellarUser, quote, hash, validUntil, now }) => ({
  source: "stellar",
  user, // the EVM address = the Aster account credited
  stellarUser,
  chainId: 42161, // credited on Aster via Arbitrum (used by shared notices)
  chainKey: "ARB",
  asset: "USDC",
  decimals: 6,
  isNative: false,
  contract: null,
  amount: quote.amount,
  fee: quote.fee,
  maxRelayFee: quote.maxRelayFee,
  receiveMin: quote.receiveMin,
  receiveMax: quote.receiveMax,
  needsApprove: false,
  baseline: null,
  startedAt: now,
  stellarHash: hash,
  validUntil: validUntil || now + 5 * 60 * 1000,
  sentAt: null, // submitted (RPC accepted)
  confirmedAt: null, // Stellar tx SUCCESS (burn done)
  attestedAt: null, // Circle attestation complete
  irisSlow: false,
  relayDelayed: false,
  creditedAt: null,
  creditedAmount: null,
  failed: null,
  interrupted: null,
  unknownStatus: false,
  slow: false,
});

export const isStellarRecord = (r) => !!r && r.source === "stellar";

// submitting | submitted | attested | delayed | credited | failed
export const stellarStage = (r) => {
  if (!r) return null;
  if (r.failed) return "failed";
  if (r.creditedAt) return "credited";
  if (r.attestedAt) return r.relayDelayed ? "delayed" : "attested";
  if (r.confirmedAt || r.sentAt) return "submitted";
  return "submitting";
};

// Aster deposit-history row for this deposit: a USDC DEPOSIT (relayer's Arbitrum tx, hash unknown
// to us) whose amount is between net - maxRelayFee and net, after the deposit started.
export const matchesStellarCredit = (row, r) => {
  if (!row || row.type !== "DEPOSIT" || String(row.asset) !== "USDC") return false;
  const amt = Number(row.amount);
  const lo = Number(r.receiveMin) - 1e-6;
  const hi = Number(r.receiveMax) + 1e-6;
  return amt >= lo && amt <= hi && Number(row.time) >= r.startedAt - 60000;
};

// One step of the tracker. inputs (any may be undefined = not fetched this tick):
//   txStatus: 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'ERROR'
//   iris: { state: 'complete' | 'pending' | 'error' }
//   history: [rows] (Aster deposit-withdraw-history)
// Returns a patch (object) or null. Never marks failed unless Stellar says the tx failed or it
// provably never ran (NOT_FOUND well after its own time bound).
export const stellarDepositTick = (r, { txStatus, iris, history, now }) => {
  if (!isStellarRecord(r) || r.failed || r.creditedAt) return null;
  const p = {};
  let confirmed = !!r.confirmedAt;
  if (!confirmed && txStatus) {
    if (txStatus === "SUCCESS") {
      p.confirmedAt = now;
      p.sentAt = r.sentAt || now;
      confirmed = true;
    } else if (txStatus === "FAILED") {
      return { failed: { step: "deposit", text: "The Stellar transaction failed. Your USDC stayed in your wallet (only the network fee was spent)." } };
    } else if (txStatus === "NOT_FOUND" && now > (r.validUntil || r.startedAt) + NOT_FOUND_GRACE_MS) {
      return { failed: { step: "deposit", text: "The deposit didn't go through on Stellar. Nothing left your wallet. You can try again.", nothingSent: true } };
    }
  }
  if (confirmed && !r.attestedAt) {
    if (iris && iris.state === "complete") p.attestedAt = now;
    else if (!r.irisSlow && now - (p.confirmedAt || r.confirmedAt) > S.irisTimeoutMs) p.irisSlow = true;
  }
  if (Array.isArray(history) && (confirmed || r.sentAt)) {
    const row = history.find((x) => matchesStellarCredit(x, r));
    if (row && row.state === "SUCCESS") {
      return { ...p, attestedAt: p.attestedAt || r.attestedAt || now, confirmedAt: p.confirmedAt || r.confirmedAt || now, creditedAt: now, creditedAmount: String(row.amount), relayDelayed: false };
    }
  }
  const attestedAt = p.attestedAt || r.attestedAt;
  if (attestedAt && !r.relayDelayed && now - attestedAt > S.relayDelayMs) p.relayDelayed = true;
  return Object.keys(p).length ? p : null;
};

// What the tracker should fetch for this record now.
export const stellarNeeds = (r) => {
  if (!isStellarRecord(r) || r.failed || r.creditedAt) return { tx: false, iris: false, history: false };
  return { tx: !r.confirmedAt, iris: !!r.confirmedAt && !r.attestedAt, history: !!r.confirmedAt };
};
