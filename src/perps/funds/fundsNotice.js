// Texts for Perps deposit / withdrawal notices (pure, unit tested).
// event: 'credited' | 'arrived' | 'failed' | 'unknown'
import { chainById, displayName } from "../api/asterAssets";

export const fundsNoticeText = (kind, event, record, unknownText) => {
  const asset = displayName((record && record.asset) || "USDT");
  if (kind === "deposit") {
    if (event === "credited") return { title: "Deposit credited", body: `${record.amount} ${asset} is now in your Perps account.` };
    if (event === "unknown") return { title: "Deposit status unknown", body: unknownText };
    return { title: "Deposit failed", body: (record.failed && record.failed.text) || "The deposit didn't go through." };
  }
  if (event === "arrived") {
    return { title: "Withdrawal arrived", body: `${record.receive} ${asset} arrived in your wallet on ${chainById(record.chainId).name}.` };
  }
  return { title: "Withdrawal failed", body: (record.failed && record.failed.text) || "The withdrawal didn't go through." };
};
