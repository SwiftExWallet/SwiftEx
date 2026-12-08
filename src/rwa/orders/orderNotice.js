// Texts for "order settled" notices + the exact amount received (pure, unit tested).
import { ethers } from "ethers";
import { fromUnits, fmtAmount, fmtSig } from "../utils/amounts";
import { STAGE_TEXT } from "./orderState";

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const STABLES = ["USDC", "USDT"];

// Sum of the out-token Transfer logs TO the wallet in a fill receipt (raw units string), or null
// when the receipt has none (wrong tx / not ours).
export const receivedFromReceipt = (receipt, tokenAddress, wallet) => {
  if (!receipt || !Array.isArray(receipt.logs) || !tokenAddress || !wallet) return null;
  const token = String(tokenAddress).toLowerCase();
  const to = ethers.utils.hexZeroPad(String(wallet).toLowerCase(), 32).toLowerCase();
  let sum = ethers.BigNumber.from(0);
  let found = false;
  receipt.logs.forEach((l) => {
    const topics = (l && l.topics) || [];
    if (String(l.address || "").toLowerCase() !== token) return;
    if (String(topics[0] || "").toLowerCase() !== TRANSFER_TOPIC) return;
    if (String(topics[2] || "").toLowerCase() !== to) return;
    try {
      sum = sum.add(ethers.BigNumber.from(l.data));
      found = true;
    } catch (e) {
      // malformed log: skip
    }
  });
  return found && !sum.isZero() ? sum.toString() : null;
};

// "1.87" for stablecoins (cents, rounded down), "0.0055" / "1.2345" for stock tokens.
export const fmtReceived = (units, token) => {
  const human = fromUnits(units, token.decimals);
  if (human === null) return null;
  const v = Number(human);
  if (STABLES.includes(String(token.symbol).toUpperCase()) && v >= 0.01) return fmtAmount(human, 2);
  return fmtSig(v, 2);
};

// received: { units, exact } | null  ->  { title, body }
export const orderNoticeText = (record, received) => {
  const sym = record.symbol;
  if (record.stage === "filled") {
    const out = record.outToken || {};
    const units = received && received.units ? received.units : record.expectedOut;
    const amt = units ? fmtReceived(units, out) : null;
    const exact = !!(received && received.units && received.exact);
    const title = record.side === "sell" ? `Sold ${sym}` : `Bought ${sym}`;
    const body = amt ? `Received ${exact ? "" : "about "}${amt} ${out.symbol}.` : "The tokens are in your wallet.";
    return { title, body };
  }
  if (record.stage === "expired" || record.stage === "cancelled") {
    return { title: `${sym} order expired`, body: "Nothing was traded. Your funds are still in your wallet." };
  }
  return { title: `${sym} order failed`, body: record.error || STAGE_TEXT.failed };
};
