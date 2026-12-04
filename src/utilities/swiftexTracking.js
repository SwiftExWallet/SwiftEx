import * as StellarSdk from '@stellar/stellar-sdk/axios';

// Public, on-chain marker that a trade was made through SwiftEx, so analytics
// (e.g. DefiLlama) can attribute it without trusting our own API.
// Never change this value: every past tagged trade is identified by it.
export const SWIFTEX_TAG = 'swiftex';

// Memo for SwiftEx-built Stellar swap/offer transactions only.
// Do NOT use on payments or NEAR Intents deposits: those memos belong to the
// user or to NEAR.
export const swiftexSwapMemo = () => StellarSdk.Memo.text(SWIFTEX_TAG);
