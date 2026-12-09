// Withdraw from Perps to the wallet's own Stellar address (USDC).
// Design: Aster's user-withdraw pays USDC on Arbitrum to OUR withdraw contract (receiver), then the
// SwiftEx relayer calls the contract, which keeps a small fee (<= the user's signed maxRelayFee)
// and burns via CCTP (Arbitrum 3 -> Stellar 27) to Circle's Stellar CctpForwarder with a hook that
// names the user's Stellar address. The user signs an EIP-712 "send to Stellar" intent for the
// contract. The contract is NOT deployed yet: while PERPS_STELLAR_WITHDRAW.contract is null the
// option shows "Coming soon" and nothing is signed.
// Never log signatures.
import { ethers } from "ethers";
import * as StellarSdk from "@stellar/stellar-sdk/axios";
import { PERPS_STELLAR_WITHDRAW } from "../config";

const W = PERPS_STELLAR_WITHDRAW;

export const STELLAR_WITHDRAW_TYPES = {
  StellarWithdraw: [
    { name: "stellarRecipient", type: "string" },
    { name: "amount", type: "uint256" },
    { name: "maxRelayFee", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};
const EIP712_DOMAIN_TYPE = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];

export const stellarWithdrawContract = (cfg = W) => cfg.contract || null;
// null = ready; otherwise the reason the option is not available yet.
export const stellarWithdrawUnavailable = (cfg = W) => (stellarWithdrawContract(cfg) ? null : "Coming soon");

// USDC (6 decimals on Arbitrum) "1.5" -> "1500000". null if invalid / more than 6 decimals.
export const toUsdc6 = (v) => {
  const s = String(v === null || v === undefined ? "" : v).trim();
  if (!/^\d+(\.\d{0,6})?$/.test(s)) return null;
  return ethers.utils.parseUnits(s, 6).toString();
};

export const stellarWithdrawDomain = (contract) => ({
  name: "SwiftExStellarWithdraw",
  version: "1",
  chainId: W.chainId, // 42161
  verifyingContract: ethers.utils.getAddress(contract),
});

// Typed data the user signs. amount / maxRelayFee in 6-dec USDC units (strings), nonce + deadline
// (unix seconds) as decimal strings.
export const buildStellarWithdrawIntent = ({ contract, stellarRecipient, amount, maxRelayFee, nonce, deadline }) => {
  if (!contract) throw new Error("Withdraw to Stellar is coming soon");
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(String(stellarRecipient || ""))) throw new Error("Invalid Stellar address");
  const amt = toUsdc6(amount);
  const fee = toUsdc6(maxRelayFee);
  if (amt === null || fee === null || ethers.BigNumber.from(amt).lte(fee)) throw new Error("Invalid amount");
  return {
    primaryType: "StellarWithdraw",
    types: { EIP712Domain: EIP712_DOMAIN_TYPE, ...STELLAR_WITHDRAW_TYPES },
    domain: stellarWithdrawDomain(contract),
    message: {
      stellarRecipient,
      amount: amt,
      maxRelayFee: fee,
      nonce: String(nonce),
      deadline: String(deadline),
    },
  };
};

// The 32-byte EIP-712 digest the contract must recover the signer from.
export const stellarWithdrawDigest = (typed) => ethers.utils._TypedDataEncoder.hash(typed.domain, STELLAR_WITHDRAW_TYPES, typed.message);

// Circle CctpForwarder hook (Stellar destination): bytes24(0) | uint32 version 0 | uint32 L | L bytes
// strkey (UTF-8). Same format Hunny's SwiftExRouterEVM._checkStellarHook validates.
export const encodeStellarForwarderHook = (stellarRecipient) => {
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(String(stellarRecipient || ""))) throw new Error("Invalid Stellar address");
  const key = ethers.utils.toUtf8Bytes(stellarRecipient);
  return ethers.utils.hexConcat([ethers.utils.hexZeroPad("0x", 24), ethers.utils.hexZeroPad("0x00", 4), ethers.utils.hexZeroPad(ethers.utils.hexlify(key.length), 4), key]);
};

// Sign the intent with the main wallet (app signer, PIN/biometric). Refuses while the contract is null.
export const signStellarWithdrawIntent = async ({ walletAddress, typed, cfg = W }) => {
  if (stellarWithdrawUnavailable(cfg)) throw new Error("Withdraw to Stellar is coming soon");
  if (typed.domain.verifyingContract.toLowerCase() !== cfg.contract.toLowerCase()) throw new Error("Wrong contract");
  // Loaded lazily so this module stays pure for tests and the status card.
  const { nativeSign } = require("../../utilities/NativeSign");
  const { signature } = await nativeSign({ type: "eip712", chainName: "arb", walletAddress, typedData: typed });
  const signer = ethers.utils.verifyTypedData(typed.domain, STELLAR_WITHDRAW_TYPES, typed.message, signature);
  if (signer.toLowerCase() !== String(walletAddress).toLowerCase()) throw new Error("Local signature check failed. Nothing was sent.");
  return signature;
};

// Withdraw-to-Stellar progress (WithdrawStatusCard, destination "stellar"):
// paid (Aster paid our contract) -> sent (contract burned to Stellar) -> received (Horizon USDC up).
export const stellarWithdrawStage = (t) => {
  if (!t) return null;
  if (t.failed) return "failed";
  if (t.receivedAt) return "received";
  if (t.stellarSentAt) return "sent";
  if (t.sentAt || t.txHash) return "paid";
  return "requested";
};
