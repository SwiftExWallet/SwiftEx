import { Networks, StrKey } from '@stellar/stellar-sdk/axios';
import { ENVIRONMENT, SRB_RPC_URL, STELLAR_URL } from '../Dashboard/constants';
import { SRBRPC } from '../Dashboard/exchange/crypto-exchange-front-end-main/src/ExchangeConstants';

const NetworkConfig = {
  network: ENVIRONMENT === "TESTNET" ? "testnet" : "mainnet",
  signerNetwork: ENVIRONMENT === "TESTNET" ? "testnet" : "public",
  networkPassphrase: ENVIRONMENT === "TESTNET" ? Networks.TESTNET : Networks.PUBLIC,
  rpcUrl: SRBRPC,
  horizonUrl: STELLAR_URL.URL,
  explorerBaseUrl: STELLAR_URL.EXPERT_URL,
  vaults: ENVIRONMENT === "TESTNET" ? [
    {
      id: 'swiftex-usdc-vault',
      name: 'SwiftEx USDC Vault',
      shareSymbol: 'swUSDC',
      description:
        'Upgradable single-asset vault deployed via DeFindex factory with Blend Protocol yield strategy.',
      poolLabel: 'Upgradable Blend Strategy',
      vaultAddress: 'CBTKWXDJFXTJBWZRCOWODBR2Y7FPK5A6LX6TI5USVOJCIR6QXUABGDPS',
      strategyAddress: 'CALLOM5I7XLQPPOPQMYAHUWW4N7O3JKT42KQ4ASEEVBXDJQNJOALFSUY',
      strategyName: 'Blend Testnet USDC Strategy',
      underlyingProtocol: 'Blend Protocol',
      isUpgradable: true,
      underlyingAsset: {
        code: 'USDC',
        symbol: 'USDC',
        name: 'Blend Testnet USD Coin',
        decimals: 7,
        contractId: 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU',
        issuer: 'GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56',
        oraclePriceUsd: 1.0,
      },
      vaultManager: 'GBGTSXNXED7NYEDCHVQZ7FF3J2QHPYFI3DA5UOZIFIHBQ444RA6NOTPY',
      roles: {
        vaultManager: 'GBGTSXNXED7NYEDCHVQZ7FF3J2QHPYFI3DA5UOZIFIHBQ444RA6NOTPY',
        rebalanceManager: 'GC5NTTVH3VTWLYIE2OX4WK7KKDGWQHZFWYJVOQTMBSNVFOKID7XXDQ75',
        emergencyManager: 'GBWSVCCTWXP2Y6FT22HQL37GTJJLKZQGW2ZMNUTTF2QGHJ7XHTS34YXD',
        feeReceiver: 'GA75EEBNJHRGABDM2FDVDMXAPXWULBHTHX7Q7LVWTFHVLAKWC4YOKOPY',
      },
    },
  ] : [
    {
      id: 'swiftex-usdc-mainnet',
      name: 'SwiftEx USDC Vault',
      symbol: 'sxUSDC',
      description:
        'Upgradable single-asset vault deployed via DeFindex factory with Blend Protocol yield strategy.',
      poolLabel: 'Upgradable Blend Strategy',
      vaultAddress: 'CAU2JVUBWMQJIZGN3RJH5J7MYXDYMZXUHSBMGSUX776M363DASKEKTYF',
      strategyAddress: 'CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP',
      strategyName: 'Blend Mainnet USDC Strategy',
      underlyingProtocol: 'Blend Protocol',
      targetApyPercent: 0,
      isUpgradable: true,
      expectedApyBps: 0,
      underlyingAsset: {
        code: 'USDC',
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 7,
        contractId: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
        issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
        oraclePriceUsd: 1.0,
      },
      roles: {
        vaultManager: 'GDN5C6BOV6IZWH6LIPHSHYGK2DNI7K77OPN5KHOTKCWRVL2EJOMSXVT4',
        rebalanceManager: 'GCYUQDAMSCAROATHWWSGGLRD6AKFVGCNMETQ5WJDTFKQ57HGIPW6CDBJ',
        emergencyManager: 'GCT23BQLGWA77CKEDKDGAMHP2X3YVRUF2IWTLKFJG4ULGJQOOM6KZITW',
        feeReceiver: 'GCKTFMGOC5MFGSNSY3GKOOV3IGB7HRRWIQWFKVXMVSYY3ATEBSUH5VBS',
      },
    },
    {
      id: 'swiftex-eurc-mainnet',
      name: 'SwiftEx EURC Vault',
      symbol: 'sxEURC',
      description:
        'Upgradable single-asset EURC vault deployed via DeFindex factory with Blend Protocol yield strategy.',
      poolLabel: 'Upgradable Blend Strategy',
      vaultAddress: 'CCP6XFPDALTD7KARBN3RQLT4776SSN4VKI4AOI52DCT4RNJKEA3NXQH7',
      strategyAddress: 'CC5CE6MWISDXT3MLNQ7R3FVILFVFEIH3COWGH45GJKL6BD2ZHF7F7JVI',
      strategyName: 'Blend Mainnet EURC Strategy',
      underlyingProtocol: 'Blend Protocol',
      targetApyPercent: 0,
      isUpgradable: true,
      expectedApyBps: 0,
      underlyingAsset: {
        code: 'EURC',
        symbol: 'EURC',
        name: 'Euro Coin',
        decimals: 7,
        contractId: 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV',
        issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2',
        iconUrl:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x1aBaEA1f7C250DC88698707C3971a823ac29E309/logo.png',
        oraclePriceUsd: 1.08,
      },
      roles: {
        vaultManager: 'GDN5C6BOV6IZWH6LIPHSHYGK2DNI7K77OPN5KHOTKCWRVL2EJOMSXVT4',
        rebalanceManager: 'GCYUQDAMSCAROATHWWSGGLRD6AKFVGCNMETQ5WJDTFKQ57HGIPW6CDBJ',
        emergencyManager: 'GCT23BQLGWA77CKEDKDGAMHP2X3YVRUF2IWTLKFJG4ULGJQOOM6KZITW',
        feeReceiver: 'GCKTFMGOC5MFGSNSY3GKOOV3IGB7HRRWIQWFKVXMVSYY3ATEBSUH5VBS',
      },
    },
  ],
};

const isValidVault = v =>
  StrKey.isValidContract(v.vaultAddress) &&
  StrKey.isValidContract(v.strategyAddress) &&
  StrKey.isValidContract(v.underlyingAsset.contractId);

export const getEarnEnvironment = () => {
  const env = NetworkConfig;
  return { ...env, vaults: env.vaults.filter(isValidVault) };
};

export const getExplorerTxUrl = hash => `${getEarnEnvironment().explorerBaseUrl}/tx/${hash}`;
export const getExplorerContractUrl = address => `${getEarnEnvironment().explorerBaseUrl}/contract/${address}`;
