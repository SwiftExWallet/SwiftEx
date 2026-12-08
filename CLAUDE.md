# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

SwiftEx Wallet: a multi-chain crypto wallet in React Native 0.84 (React 19, plain JS, little TypeScript). It supports EVM chains (ETH, BNB, Polygon, Arbitrum, Optimism, Base, Avalanche) and Stellar (SDEX, AMM, Soroban). Node ≥ 22.11.

## Commands

```sh
npm install
cd ios && pod install && cd ..        # iOS only
npm start -- --reset-cache            # Metro
npm run android                       # or: npm run ios
npm run lint                          # eslint .
npm test                              # jest (preset: react-native)
npx jest src/perps                    # one feature's tests
npx jest src/perps/__tests__/money.test.js   # one file
npx jest -t "name of test"            # by test name
node tools/rwa/buildRwaAssets.js      # regenerate src/rwa/data/rwaAssets.json, then: npx jest src/rwa
```

Release builds: `cd android && ./gradlew assembleRelease` (APK) or `bundleRelease` (AAB). On iOS, archive `ios/test_app.xcworkspace` in Xcode. The iOS app is registered as `test_app` and Android uses `app.json`'s name (`index.js`).

## Environment / config

- Secrets and endpoints come from a root `.env` (not committed) through `import { ... } from '@env'`. The README lists the keys. Most of them are re-exported from `src/Dashboard/constants.js` (`RPC`, `STELLAR_URL`, ...) and `src/Dashboard/exchange/crypto-exchange-front-end-main/src/ExchangeConstants.js` (`SRBRPC`, ...).
- Testnet and mainnet are chosen by `ENVIRONMENT === "TESTNET"`, which many files import from `src/Dashboard/constants`. The committed `constants.js` does not export `ENVIRONMENT` or `SRB_RPC_URL`, and `babel.config.js` has no `@env` plugin, so local developer setups provide these. Do not "fix" this by hardcoding values.
- `babel.config.js` uses `transform-remove-console`, so `console.*` calls are removed from builds.
- Node core modules (crypto, stream, net, fs, ...) are polyfilled through `metro.config.js` `extraNodeModules`, the `react-native`/`browser` maps in `package.json`, `shims/`, `polyfills/` and `shim.js`. `index.js` loads polyfills before anything else. Keep that import order.
- `jest.config.js` transforms some ESM-only packages (`@stellar`, `@noble`, `@exodus`, `uint8array-extras`). If a new ESM dependency breaks Jest, add it there.

## Architecture

- **Entry:** `index.js` (polyfills, FCM/notifee handlers, Perps push hook) → `App.js` (ErrorBoundary, Stallion OTA, Redux `Provider`, NativeBase and Paper providers) → `src/Routes/Navigation.js`. That file holds the React Navigation native stack and the bottom tabs and registers every screen.
- **State:** a single Redux store (`src/components/Redux/Store.js`, redux-thunk). Auth and wallet actions are in `actions/auth.js` and the reducers in `reducers/`. Newer feature modules keep their own state in local stores and hooks, not Redux.
- **Key custody and signing:** private keys never stay in JS. Signing and key storage go through native modules: `TransactionSigner`, `StellarSigner` and `StorageModule` (Kotlin in `android/app/src/main/java/com/app/`, Swift in `ios/test_app/`). JS wrappers are in `src/utilities/NativeSign.js` (EVM broadcast with RPC fallback, Stellar signing) and the related `signingReview.js`, `transactionAuth.js` and `pinAuth.js`. Per CONTRIBUTING (README): all wallet key operations must go through native modules, and never log keys or mnemonics.
- **Legacy core** (`src/Dashboard/`): home, wallets, send, transactions, WalletConnect (`walletConnect/`), notifications, and reusable UI (`reusables/`: toasts, headers, PnL view). `src/Dashboard/exchange/crypto-exchange-front-end-main/src/` is a folded-in former web exchange front end. It now holds the Stellar DEX pages (`pages/stellar/`), bridge/ramp components, the API client (`api`, `proxyRequest`) and token/price utils.
- **Shared chain utilities** (`src/utilities/`): `TokenUtils.js` (the `CHAINS` config that the signer uses), `StellarUtils.js`, `rpcPool.js`, 1inch Fusion swap (`SwapFusion.js`, `fusionCheck.js`, `swapGuard.js`), and portfolio selectors.
- **Newer feature modules** each live in their own folder with `config.js`, `screens/`, `components/`, `hooks/`, `api/` and `__tests__/`:
  - `src/perps/`: perpetuals on Aster DEX. `network.js` holds every mainnet/testnet value, and `perpsNetwork.test.js` pins the mainnet values. Liquidation alerts are in `alerts/` and talk to `alerts.swiftexchange.io`. Agent-key signing is in `api/asterAgent.js` and `storage/agentKeyStore.js`.
  - `src/rwa/`: tokenized stocks, ETFs and gold, traded with the guarded 1inch Fusion flow. The asset list is the generated `data/rwaAssets.json`. Region rules in `config.js` fail closed.
  - `src/earn/`: Stellar/Soroban vaults (`EarnModule.js`, `service.js`).
  - `src/nearIntent/`: NEAR Intents (Defuse one-click) cross-chain flows, including Stellar account activation.
- **Feature flags:** each module's `config.js` exports a switch (`PERPS_ENABLED`, `RWA_ENABLED`, ...) and a country blocklist checked against `AppStatusChecks.countryCode`. When a flag is off, the app must look and behave exactly as it did before the feature existed. Gate navigation entries and entry points on the flag, as `Navigation.js` does.

## Conventions seen in the codebase

- Money and amount math uses string/decimal helpers (for example `src/perps/utils/decimal.js`), not JS floats. Tests cover these pure functions.
- Tests exist only for pure logic, in feature `__tests__/` folders. There are no component or E2E tests.
- When a change could alter mainnet behavior while adding testnet support, keep the mainnet values identical and pin them in a test, as Perps does.
