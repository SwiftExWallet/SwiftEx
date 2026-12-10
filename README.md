# SwiftEx Wallet

Multi-chain crypto wallet for Ethereum, BNB, Polygon, Stellar DEX, and more.

![React Native](https://img.shields.io/badge/React%20Native-Platform-61DAFB?logo=react&logoColor=black)
![Android](https://img.shields.io/badge/Android-supported-3DDC84?logo=android&logoColor=white)
![iOS](https://img.shields.io/badge/iOS-supported-000000?logo=apple&logoColor=white)
![Stellar SDK](https://img.shields.io/badge/Stellar-SDK-7D00FF?logo=stellar&logoColor=white)
![WalletConnect](https://img.shields.io/badge/WalletConnect-v2-3B99FC?logo=walletconnect&logoColor=white)
![License: Apache](https://img.shields.io/badge/License-Apache-yellow.svg)

---

## Table of Contents

- [Features](#features)
- [Requirements](#requirements)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Earn Vaults](#earn-vaults)
- [Key Dependencies](#key-dependencies)
- [Building for Production](#building-for-production)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

---

## Features

- 🌐 **Multi-chain** — ETH, BNB, Polygon, Arbitrum, Optimism, Base, Avalanche, Stellar
- ⭐ **Stellar DEX** — SDEX trading, AMM swaps, P&L dashboard, offers management
- 🔗 **WalletConnect v2** — Connect to any EVM or Stellar dApp
- 🌉 **Cross-chain bridge** — Allbridge, Rango, 1inch Fusion+
- 🔒 **Biometric security** — Hardware-bound key storage (StrongBox / Secure Enclave)
- 📊 **Portfolio tracking** — Real-time balances, P&L analytics, trade history
- 💳 **USDC on/off ramp** — Fiat access via RampProvider and Banxa
- 💰 **Earn** — USDC and EURC yield vaults on Stellar (DeFindex + Blend Protocol)

---

## Requirements

| Tool | Version |
|---|---|
| Node.js | ≥ 22.11 |
| npm | ≥ 10 |
| React Native CLI | latest |
| Android Studio | Hedgehog or newer |
| Xcode | 15+ |
| CocoaPods | ≥ 1.15 |
| Java (JDK) | 17 |
| Ruby | ≥ 3.0 (iOS) |

**Android SDK**

- `minSdkVersion` 24
- `compileSdkVersion` 36
- `targetSdkVersion` 36
- Build Tools 36.0.0
- Kotlin 2.1.20

**iOS**

- Minimum deployment target: iOS 15.6

---

## Getting Started

### 1. Clone the repo

```bash
git clone https://github.com/SwiftExWallet/SwiftEx.git
cd SwiftEx
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file in the root directory:

```env
# RPC Endpoints
BSC_RPC=https://bsc-dataseed.binance.org/
MATIC_RPC=https://polygon-rpc.com/
ETH_RPC=https://mainnet.infura.io/v3/YOUR_INFURA_KEY
ETH_RPC_MAIN_NET=https://mainnet.infura.io/v3/YOUR_INFURA_KEY
INFURA_RPC=https://mainnet.infura.io/v3/YOUR_INFURA_KEY

# Stellar
STELLAR_RPC=https://horizon.stellar.org
STELLAR_EXPERT_URL=https://stellar.expert

# Backend
PROXY_BACKEND_URL=https://your-backend.com
SERVER_BACKEND_URL=https://your-backend.com

# App config
USER_ENV=production
APP_LOCAL_TOKEN=exchange_user_token
FCM_TOKEN_KEY=fcm_token

# Biometric challenge
CHALLENGE_OPT_DATA=swiftex_wallet_v1

# WalletConnect
VPID_KEY=your_walletconnect_project_id

# Smart Contracts
ONE_TAP_CONTRACT_ADD=0xYourContractAddress
ONE_TAP_USDC_ADD=0xYourUSDCAddress

# Price APIs
COIN_GECKO_PRICE_URL=https://api.coingecko.com/api/v3
```

> ⚠️ **Note:** Never commit `.env` to version control. Add it to `.gitignore`.

### 4. iOS setup

```bash
cd ios
pod install
cd ..
```

### 5. Run the app

**Android**

```bash
npx react-native run-android
```

**iOS**

```bash
npx react-native run-ios
```

**Start Metro separately**

```bash
npx react-native start --reset-cache
```

---

## Project Structure

```
SwiftEx/
├── android/                    # Android native code
│   └── app/src/main/java/
│       └── com/app/
│           ├── StorageModule.kt
│           ├── StellarSigner.kt
│           └── TransactionSigner.kt
├── ios/
│   └── test_app/
│       ├── AppStorageModule.swift
│       ├── StellarSigner.swift
│       └── TransactionSigner.swift
├── src/
│   ├── biometrics/
│   │   └── biometric.js
│   ├── components/Redux/
│   ├── Dashboard/
│   │   ├── exchange/
│   │   │   └── crypto-exchange-front-end-main/src/
│   │   │       ├── pages/stellar/
│   │   │       └── components/
│   │   ├── reusables/
│   │   │   └── PnlOverView.js
│   │   ├── tokens/
│   │   └── Wallets/
│   ├── Routes/
│   │   └── Navigation.js
│   ├── utilities/
│   │   ├── TokenUtils.js
│   │   ├── NativeSign.js
│   │   └── StellarUtils.js
│   └── Screens/                # Splash, AppCheck, ThemeConfig
└── .env                        # Environment variables (not committed)
```

---

## Earn Vaults

The Earn feature (`src/earn/`) uses upgradable single-asset vaults. Each vault was deployed through the DeFindex factory and earns yield from a Blend Protocol strategy. The vault list lives in `src/earn/config.js`, and the network is chosen by `ENVIRONMENT`. At load time, `getEarnEnvironment()` drops any vault whose contract addresses fail the `StrKey` check.

### Mainnet

| Vault | Share token | Asset | Vault contract | Strategy contract |
|---|---|---|---|---|
| SwiftEx USDC Vault | `sxUSDC` | USDC | `CAU2JVUBWMQJIZGN3RJH5J7MYXDYMZXUHSBMGSUX776M363DASKEKTYF` | `CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP` |
| SwiftEx EURC Vault | `sxEURC` | EURC | `CCP6XFPDALTD7KARBN3RQLT4776SSN4VKI4AOI52DCT4RNJKEA3NXQH7` | `CC5CE6MWISDXT3MLNQ7R3FVILFVFEIH3COWGH45GJKL6BD2ZHF7F7JVI` |

| Asset | Token contract | Issuer |
|---|---|---|
| USDC | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` | `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN` |
| EURC | `CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV` | `GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2` |

The two mainnet vaults share the same role accounts:

| Role | Account |
|---|---|
| Vault manager | `GDN5C6BOV6IZWH6LIPHSHYGK2DNI7K77OPN5KHOTKCWRVL2EJOMSXVT4` |
| Rebalance manager | `GCYUQDAMSCAROATHWWSGGLRD6AKFVGCNMETQ5WJDTFKQ57HGIPW6CDBJ` |
| Emergency manager | `GCT23BQLGWA77CKEDKDGAMHP2X3YVRUF2IWTLKFJG4ULGJQOOM6KZITW` |
| Fee receiver | `GCKTFMGOC5MFGSNSY3GKOOV3IGB7HRRWIQWFKVXMVSYY3ATEBSUH5VBS` |

### Testnet

| Vault | Share token | Asset | Vault contract | Strategy contract |
|---|---|---|---|---|
| SwiftEx USDC Vault | `swUSDC` | Blend Testnet USDC | `CBTKWXDJFXTJBWZRCOWODBR2Y7FPK5A6LX6TI5USVOJCIR6QXUABGDPS` | `CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY` |

Testnet USDC token contract: `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`, issuer `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`.

| Role | Account |
|---|---|
| Vault manager | `GBGTSXNXED7NYEDCHVQZ7FF3J2QHPYFI3DA5UOZIFIHBQ444RA6NOTPY` |
| Rebalance manager | `GC5NTTVH3VTWLYIE2OX4WK7KKDGWQHZFWYJVOQTMBSNVFOKID7XXDQ75` |
| Emergency manager | `GBWSVCCTWXP2Y6FT22HQL37GTJJLKZQGW2ZMNUTTF2QGHJ7XHTS34YXD` |
| Fee receiver | `GA75EEBNJHRGABDM2FDVDMXAPXWULBHTHX7Q7LVWTFHVLAKWC4YOKOPY` |

To add a vault, add an entry to the matching array in `src/earn/config.js`, then add it to the tables above.

---

## Key Dependencies

| Package | Purpose |
|---|---|
| `@stellar/stellar-sdk` v16 | Stellar blockchain integration |
| `ethers` v5 | EVM transaction building |
| `@walletconnect/web3wallet` v2 | dApp connectivity |
| `react-native-biometrics` | Hardware biometric auth |
| `react-native-vision-camera` | QR code scanning |
| `react-redux` | State management |
| `@react-navigation/native` | Screen navigation |
| `react-native-svg` | Charts and graphics |
| `react-native-modal` | Bottom sheets / modals |
| `react-native-snackbar` | Toast notifications |

---

## Building for Production

**Android (Release APK)**

```bash
cd android
./gradlew assembleRelease
# Output: android/app/build/outputs/apk/release/app-release.apk
```

**Android (Release AAB for Play Store)**

```bash
cd android
./gradlew bundleRelease
# Output: android/app/build/outputs/bundle/release/app-release.aab
```

**iOS (Archive for App Store)**

```bash
open ios/test_app.xcworkspace
# Product → Archive → Distribute App
```

---

## Troubleshooting

<details>
<summary><strong>Metro cache issues</strong></summary>

```bash
npx react-native start --reset-cache
```
</details>

<details>
<summary><strong>Android build fails — Firebase messaging</strong></summary>

```bash
rm -rf node_modules
npm install
cd android && ./gradlew clean && cd ..
npx react-native run-android
```
</details>

<details>
<summary><strong>iOS pod issues</strong></summary>

```bash
cd ios
pod deintegrate
pod install
cd ..
```
</details>

<details>
<summary><strong>Watchman permission error</strong></summary>

```bash
watchman watch-del-all
watchman shutdown-server
```
</details>

<details>
<summary><strong>Gradle build slow</strong></summary>

Add to `~/.gradle/gradle.properties`:

```properties
org.gradle.daemon=true
org.gradle.parallel=true
org.gradle.jvmargs=-Xmx4g
```
</details>

---

## Contributing

1. Branch from `audit/security-fixes`
2. Follow existing code patterns
3. Never log private keys or mnemonics
4. All wallet key operations must go through native modules
5. Test on both Android and iOS before opening a PR

---

## License

This project is licensed under the **Apache License 2.0.** — see the [LICENSE](LICENSE) file for details.
