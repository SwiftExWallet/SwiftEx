// Feature switch for Perps. When PERPS_ENABLED is false the app must look and behave exactly as before.

import { PERPS_NETWORK } from "./network";

// On for mainnet (as before) and, since the testnet work, for TESTNET builds too (Aster testnet,
// see src/perps/network.js).
export const PERPS_ENABLED = true; // was ENVIRONMENT !== "TESTNET" (mainnet: true before and after)

// Liquidation alerts: mainnet only (the alerts server watches Aster mainnet). Testnet: no uploads,
// no DELETE calls, no bell / alerts sheet, no notification prompt.
export const PERPS_ALERTS_ENABLED = PERPS_ENABLED && PERPS_NETWORK.alertsEnabled;

// Liquidation alerts server (public URL, not a secret). See src/perps/alerts/alertsClient.js.
export const PERPS_ALERTS_URL = "https://alerts.swiftexchange.io";

// ISO country codes (from AppStatusChecks.countryCode) where Perps is hidden.
export const PERPS_BLOCKED_COUNTRIES = ['US', 'GB', 'HK'];

// SwiftEx builder (per-trade) fee: OFF. Do not send approveBuilder or builder/feeRate on orders.
//
// TODO (future, only if the product decides to charge a fee) — Aster research notes (2026-11-13):
// - User approval, signed once by the MAIN wallet: POST /fapi/v3/approveBuilder
//   params: user, nonce, signature (EIP-712 primaryType=ApproveBuilder), builder, maxFeeRate (string),
//   builderName (optional). Domain {name:'AsterSignTransaction', version:'1', chainId:56,
//   verifyingContract:0x0…0} + signatureChainId=56, like the demo's other main-wallet calls.
//   Can also be set together with the agent approval (builder / builderName / maxFeeRate params).
// - Max fee: maxFeeRate <= 0.001 (0.1%). 0.03% would be "0.0003".
// - Orders (agent-signed): POST /fapi/v3/order with builder=<address> & feeRate <= maxFeeRate.
// - Manage: POST /fapi/v3/updateBuilder, DELETE /fapi/v3/builder, GET /fapi/v3/builder;
//   builder-side: GET /fapi/v3/builder/approvedUserList, /builder/userCommissions, /builder/userTrades.
// - Requirements: builder address registered on Aster and holding >= 100 ASTER in its futures account.
// - Errors: -2031 INVALID_BUILDER_PARAMETER, -5053 USER_NOT_BOUND_TO_BUILDER.
// Sources: asterdex.github.io/aster-api-website/asterCode/endpoints, .../integration-flow,
//          github.com/asterdex/api-docs demo/aster-code.py
export const PERPS_BUILDER_FEE = null;

// ------------------------------------------------------------------ Stellar funds (dev only)
// Deposit from Stellar USDC into Perps (Circle CCTP Stellar -> Arbitrum, our router + AsterDepositor)
// and Withdraw to the wallet's Stellar address. OFF in release builds: the SwiftEx relayer that
// completes the Arbitrum side does not exist yet, so a release deposit would sit unrelayed.
// When false, no Stellar option appears anywhere and Perps funds behave exactly as before.
export const PERPS_STELLAR_FUNDS_ENABLED = __DEV__;

// While true, the deposit's last step only SIMULATES the signed transaction (Soroban
// simulateTransaction, free, nothing submitted). The submit path exists and is unit-tested; flip
// this only once the relayer is live.
export const PERPS_STELLAR_DEPOSIT_SIMULATE_ONLY = true;

export const PERPS_STELLAR = Object.freeze({
  // SwiftExRouterStellar (mainnet). bridge_to_aster(user, amount, evm_user, max_fee, max_fee_bps, max_relay_fee).
  router: "CD557IJUFUY44PALQBHEKF5BVRCO3ZUBSQ34JJ7ZGCCS5MBQGOWRTUO6",
  // AsterDepositor on Arbitrum (CCTP domain 3): mints and deposits into Aster for evm_user.
  asterDepositor: "0x108B61ad2B3c312de73Fe4404e3c857144a3E9CB",
  destinationDomain: 3,
  sourceDomain: 27, // Stellar
  usdcCode: "USDC",
  usdcIssuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  usdcDecimals: 7, // Stellar USDC; CCTP / Arbitrum USDC have 6
  // Router defaults (read live from the router; these are the fallbacks + the user's fee ceiling).
  feeBps: 50, // SwiftEx fee 0.5%; also sent as max_fee_bps (refuse if the router fee was raised)
  minAmount: "1", // USDC
  // Circle fast-transfer fee Stellar(27) -> Arbitrum(3) is 0 at finality 1000; sent as max_fee.
  circleMaxFee: "0",
  // Most the relayer may keep on Arbitrum for its gas (signed by the user inside the hook).
  maxRelayFee: "0.05", // USDC
  irisBase: "https://iris-api.circle.com",
  irisPollMs: 5000,
  irisTimeoutMs: 15 * 60 * 1000, // no attestation after this: "taking longer", keep checking
  relayDelayMs: 10 * 60 * 1000, // attested but not credited after this: "Delayed — funds are safe"
  minXlmForFees: "0.05", // XLM the account must have free (above reserves) for the Soroban fee
  stellarExpert: "https://stellar.expert/explorer/public",
  etaText: "~1–2 min",
});

// Withdraw to Stellar: Aster pays USDC on Arbitrum to our withdraw contract, which burns via
// CCTP to the user's Stellar address through Circle's Stellar CctpForwarder. The contract and
// relayer are NOT built yet: while the address is null the option shows "Coming soon" and
// nothing is signed.
export const PERPS_STELLAR_WITHDRAW = Object.freeze({
  contract: null, // SwiftExStellarWithdraw on Arbitrum (42161) — set when deployed
  chainId: 42161,
  asset: "USDC",
  cctpForwarder: "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
  cctpForwarderBytes32: "0x72bd20ff2f8281801bb05b7c29179026933256fabafeb13e94efd8ddbcfcf291",
  maxRelayFee: "0.10", // USDC the contract/relayer may keep (fee cap the user signs)
  deadlineSec: 60 * 60, // intent valid for 1 hour
  etaText: "~5–15 min",
});
