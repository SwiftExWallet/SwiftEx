import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  SafeAreaView,
  Modal,
  FlatList,
  Alert,
  NativeModules,
} from 'react-native';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import Ionicons from "react-native-vector-icons/Ionicons";
import { AMM_TOKENS, AMM_DEFAULT_FROM, AMM_DEFAULT_TO, isSameStellarAsset } from "../../../../../../utilities/stellarAssets";
import { IS_TESTNET } from "../../../../../../utilities/networkScope";
import { GetStellarTokenList } from "../../../../../../utilities/TokenUtils";
import { debounce } from 'lodash';
import { useSelector } from 'react-redux';
import { GetStellarAvilabelBalance, GetStellarUSDCAvilabelBalance } from '../../../../../../utilities/StellarUtils';
import { AMMSWAPTESTNET } from './AMMSwapTestNetUtil';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { ENVIRONMENT, STELLAR_URL } from '../../../../../constants';
import * as StellarSdk from '@stellar/stellar-sdk/axios';
import CustomInfoProvider from '../../components/CustomInfoProvider';
import {
  widthPercentageToDP as wp,
  heightPercentageToDP as hp,
} from "react-native-responsive-screen";
import { colors } from '../../../../../../Screens/ThemeColorsConfig';
import { GetAquariusSwapQuote, ExecuteAquariusSwap, submitWithTimeoutRecovery } from '../../../../../../Dashboard/exchange/crypto-exchange-front-end-main/src/pages/stellar/AquariusUtil';
import { getSafeErrorMessage } from '../../../../../../utilities/errorSanitizer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ShortTermStorage from '../../../../../../utilities/ShortTermStorage';
import { PPOST, proxyRequest } from '../../api';
import { isContractId, toSoroswapSlippageBps, getSoroswapContract, normalizeSoroswapQuote, pickBestRoute, isSameToken } from './swapRouting';
import { SRBRPC } from '../../ExchangeConstants';

const SOROSWAP_NETWORK = ENVIRONMENT === 'TESTNET' ? 'TESTNET' : 'MAINNET';
const SOROSWAP_PASSPHRASE =
  SOROSWAP_NETWORK === 'TESTNET'
    ? StellarSdk.Networks.TESTNET
    : StellarSdk.Networks.PUBLIC;

let backendRejectsSlippageBps = false;
const isSlippageBpsRejected = (err) => {
  if (err?.status !== 400) return false;
  const message = Array.isArray(err.message) ? err.message.join(" ") : String(err.message || "");
  return message.includes("slippageBps should not exist");
};

const getArchivedFootprintKeys = (transaction) => {
  const txExt = transaction?.toEnvelope?.()?.v1?.tx?.ext;
  const sorobanData = txExt?.type === 'sorobanData' ? txExt.sorobanData : null;
  const indexes = sorobanData?.ext?.resourceExt?.archivedSorobanEntries;
  if (!indexes || !indexes.length) return [];
  const readWrite = sorobanData.resources?.footprint?.readWrite || [];
  return indexes.map((i) => readWrite[Number(i)]).filter(Boolean);
};

const toDisplay = (raw, decimals = 7) => {
  const value = String(raw ?? '0').padStart(decimals + 1, '0');
  return `${value.slice(0, -decimals)}.${value.slice(-decimals)}`;
};

const fetchExpertBalances = async (address) => {
  const response = await fetch(`${STELLAR_URL.BASEROUTE}/account/${address}/value`);
  if (!response.ok) throw new Error(`Stellar Expert ${response.status}`);
  const json = await response.json();
  return Array.isArray(json.balances) ? json.balances : [];
};

const AMMSwap = ({ FROM_TOKEN = null, TO_TOKEN = null }) => {
  const state=useSelector((state)=>state);
  const [assetTrustRequired, setassetTrustRequired] = useState([]);
  const [fromToken, setFromToken] = useState({ ...AMM_DEFAULT_FROM, balance: '1,245.32' }); // network-aware: utilities/stellarAssets.js
  
  const [toToken, setToToken] = useState({ ...AMM_DEFAULT_TO });
  const slippageScale = [
    { value: "0.1", key: "0.1%" },
    { value: "0.5", key: "0.5%" },
    { value: "1", key: "1%" },
    { value: "1.5", key: "1.5%" },
    { value: "2", key: "2%" },
    { value: "2.5", key: "2.5%" },
  ];
  const navigation = useNavigation();
  const [fromAmount, setFromAmount] = useState('');
  const [toAmount, setToAmount] = useState('');
  const [fromBal, setFromBal] = useState(0.00);
  const [toBal, setToBal] = useState(0.00);
  const [refreshingFromBal, setRefreshingFromBal] = useState(false);
  const [refreshingToBal, setRefreshingToBal] = useState(false);
  const [exchangeRes, setexchangeRes] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [tokenBurn, settokenBurn] = useState(false);
  const [needsTrust, setNeedsTrust] = useState(false);
  const [swapPhase, setSwapPhase] = useState(null); // null | 'trusting' | 'swapping'
  const [tokenModalVisible, setTokenModalVisible] = useState(false);
  const [tokenTypeSelection, settokenTypeSelection] = useState(0);
  const [messageError,setmessageError]=useState(null);
  const [showReverse,setshowReverse]=useState(false);
  const isFocused=useIsFocused();
  const [ammTokens, setAmmTokens] = useState(AMM_TOKENS);
  useEffect(() => {
    if (!IS_TESTNET || !isFocused) return;
    let cancelled = false;
    GetStellarTokenList()
      .then((list) => {
        if (cancelled || !Array.isArray(list) || list.length === 0) return;
        setAmmTokens(list.map((token) => {
          if (!token?.issuer || !token?.code) return token;
          try {
            return { ...token, contract: new StellarSdk.Asset(token.code, token.issuer).contractId(SOROSWAP_PASSPHRASE) };
          } catch {
            return token;
          }
        }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isFocused]);

  const [sorobanRawBalances, setSorobanRawBalances] = useState(() => new Map());
  useEffect(() => {
    if (!IS_TESTNET || !isFocused || !state?.STELLAR_PUBLICK_KEY) return;
    let cancelled = false;
    fetchExpertBalances(state.STELLAR_PUBLICK_KEY)
      .then((balances) => {
        if (cancelled) return;
        const map = new Map();
        balances
          .filter((b) => isContractId(b.asset))
          .forEach((b) => map.set(b.asset, b.balance));
        setSorobanRawBalances(map);
      })
      .catch((error) => console.warn("AMM Soroban balances failed", error?.message));
    return () => { cancelled = true; };
  }, [isFocused, tokenModalVisible, state?.STELLAR_PUBLICK_KEY]);
  const [findToken, setfindToken] = useState('');
  const [activeProvider, setActiveProvider] = useState("SDEX");
  const [isOptionsVisible, setIsOptionsVisible] = useState(false);
  const [isAquaSwapUse, setIsAquaSwapUse] = useState(true);
  const [optionalSlippage, setOptionalSlippage] = useState(slippageScale[2].key);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem("isAquaSwapUse");
        if (saved !== null) {
          setIsAquaSwapUse(saved === 'true');
        }
      } catch (e) {
        console.error('Error loading isAquaSwapUse preference:', e);
      }
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.setItem("isAquaSwapUse", String(isAquaSwapUse)).catch((e) => {
      console.error('Error saving isAquaSwapUse preference:', e);
    });
  }, [isAquaSwapUse]);


  useEffect(() => {
    setassetTrustRequired([]);
  }, [isFocused, fromToken, toToken])

  const swapInFlight = useRef(false);
  useEffect(() => {
    if (!tokenBurn) {
      setSwapPhase(null);
      swapInFlight.current = false;
    }
  }, [tokenBurn]);

  // Button label: "Trust & Swap" when the wallet has no trustline for the output token.
  useEffect(() => {
    const walletAddress = state?.STELLAR_PUBLICK_KEY;
    setNeedsTrust(false);
    if (!isFocused || !walletAddress || !toToken?.issuer || toToken.code === 'XLM') return;
    let cancelled = false;
    new StellarSdk.Horizon.Server(STELLAR_URL.URL)
      .loadAccount(walletAddress)
      .then((account) => {
        if (cancelled) return;
        const trusted = account.balances?.some(
          (b) => b.asset_code === toToken.code && b.asset_issuer === toToken.issuer
        );
        setNeedsTrust(!trusted);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isFocused, toToken?.code, toToken?.issuer, state?.STELLAR_PUBLICK_KEY]);

  useEffect(() => {
    if (FROM_TOKEN && TO_TOKEN) {
      setFromToken(FROM_TOKEN);
      setToToken(TO_TOKEN);
    }
  }, [isFocused])

  useEffect(() => {
    settokenBurn(false)
    setshowReverse(false)
    setFromAmount('');
    setToAmount('');
    setFromBal(0.00);
    setToBal(0.00);
    setexchangeRes(null);
    setIsLoading(false);
    setTokenModalVisible(false);
    settokenTypeSelection(0);
    setmessageError(null);
    handleInitBal(fromToken?.code, toToken?.code, fromToken?.issuer, toToken?.issuer, fromToken?.contract, toToken?.contract)
  }, [])

  const handleInitBal = async (asset, asset1, assetIssuer, asset1Issuer, assetContract, asset1Contract) => {
    const res = await BridgeUSDCValidation(asset === "XLM" ? "native" : asset, assetIssuer, assetContract);
    if (res != null) {
      setFromBal(parseFloat(res?.balance)?.toFixed(7));
    } else {
      setFromBal(0.00);
    }
    const res1 = await BridgeUSDCValidation(asset1 === "XLM" ? "native" : asset1, asset1Issuer, asset1Contract);
    if (res1 != null) {
      setToBal(parseFloat(res1?.balance)?.toFixed(7));
    } else {
      setToBal(0.00);
    }
  }

  const myAssetBalances = React.useMemo(() => {
    const portfolio = state?.activeWalletPortFolio;
    const portfolioTokens = Array.isArray(portfolio) ? portfolio : portfolio?.tokens;
    const map = new Map();
    if (!Array.isArray(portfolioTokens)) return map;

    portfolioTokens
      .filter((t) => t.chain === 'Stellar' || t.chain === 'STR')
      .forEach((t) => {
        const code = t.symbol || t.code;
        const balance = parseFloat(t.balance) || 0;
        const identifiers = [t.contractAddress, t.contract, t.issuer]
          .filter(Boolean)
          .map((value) => String(value).toLowerCase());

        if (t.contractAddress === 'Native' || code === 'XLM') {
          map.set('native', balance);
          map.set('xlm:native', balance);
        }
        identifiers.forEach((identifier) => {
          map.set(`${code}:${identifier}`, balance);
        });
      });

    return map;
  }, [state?.activeWalletPortFolio]);

  const getHeldBalance = (token) => {
    const code = token?.code || token?.symbol;
    const candidates = [];
    if (code === 'XLM' || token?.issuer == null && !token?.contract) {
      candidates.push('native', 'xlm:native');
    }
    [token?.contract, token?.issuer]
      .filter(Boolean)
      .forEach((identifier) => candidates.push(`${code}:${String(identifier).toLowerCase()}`));

    for (const key of candidates) {
      const balance = myAssetBalances.get(key);
      if (balance !== undefined) return balance;
    }
    if (isContractId(token?.contract) && sorobanRawBalances.has(token.contract)) {
      return parseFloat(toDisplay(sorobanRawBalances.get(token.contract), token?.decimals ?? 7)) || 0;
    }
    return undefined;
  };

  const refreshFromBalance = async () => {
    if (refreshingFromBal) return;
    setRefreshingFromBal(true);
    try {
      const res = await BridgeUSDCValidation(
        fromToken?.code === "XLM" ? "native" : fromToken?.code,
        fromToken?.issuer,
        fromToken?.contract
      );
      setFromBal(res != null ? parseFloat(res?.balance)?.toFixed(7) : 0.00);
    } catch (e) {
      console.error("refreshFromBalance error:", e);
    } finally {
      setRefreshingFromBal(false);
    }
  };

  const refreshToBalance = async () => {
    if (refreshingToBal) return;
    setRefreshingToBal(true);
    try {
      const res = await BridgeUSDCValidation(
        toToken?.code === "XLM" ? "native" : toToken?.code,
        toToken?.issuer,
        toToken?.contract
      );
      setToBal(res != null ? parseFloat(res?.balance)?.toFixed(7) : 0.00);
    } catch (e) {
      console.error("refreshToBalance error:", e);
    } finally {
      setRefreshingToBal(false);
    }
  };

  useEffect(() => {
    handleInitBal(fromToken?.code, toToken?.code, fromToken?.issuer, toToken?.issuer, fromToken?.contract, toToken?.contract)
    if (isValidNumber(fromAmount) && fromAmount !== "null") {
      handleInputChange(fromAmount)
    }
  }, [fromToken, toToken])

  useEffect(() => {
    if (isValidNumber(fromAmount) && fromAmount !== "null") {
      setIsLoading(true)
      handleQoutesFeatch(fromToken.code, fromToken.issuer, toToken.code, toToken.issuer, fromAmount);
    }
  }, [isAquaSwapUse, optionalSlippage])


  function isAssetData(state) {
    return state?.assetData !== undefined && state?.assetData !== null;
  }
  const getTestnetStellarBalance = async (assetCode, assetCodeIssuer, assetContract) => {
    try {
      const server = new StellarSdk.Horizon.Server(STELLAR_URL.URL);
      const account = await server.loadAccount(state.STELLAR_PUBLICK_KEY);

      const classicBalance = account.balances.find((balance) => {
        if (assetCode === "native") return balance.asset_type === "native";
        return balance.asset_code === assetCode && balance.asset_issuer === assetCodeIssuer;
      });

      if (classicBalance) {
        return { balance: classicBalance.balance };
      }

      const expertBalances = await fetchExpertBalances(state.STELLAR_PUBLICK_KEY);
      const contractBalance = expertBalances.find((balance) => {
        const contract = assetContract || assetCodeIssuer;
        return isContractId(balance.asset) && balance.asset === contract;
      });

      if (contractBalance) {
        const meta = ammTokens.find((token) => token.contract === contractBalance.asset);
        return {
          balance: toDisplay(contractBalance.balance, meta?.decimals ?? 7),
        };
      }

      return { balance: "0.00" };
    } catch (error) {
      console.error("TESTNET AMM balance fetch failed", error);
      return { balance: "0.00" };
    }
  };

  const BridgeUSDCValidation = async (assetCode, assetCodeIssuer, assetContract) => {
    if (ENVIRONMENT === "TESTNET") {
      return getTestnetStellarBalance(assetCode, assetCodeIssuer, assetContract);
    }

    const avlRes = isAssetData(state?.assetData);
    if (!avlRes) {
      if (assetCode === "native") {
        const res = await GetStellarAvilabelBalance(state?.STELLAR_PUBLICK_KEY)
        if (res?.availableBalance === "Error") {
          return null
        }
        else {
          return { "balance": res?.availableBalance }
        }
      } if (assetCode !== "native") {
        const nonNativeBal = await GetStellarUSDCAvilabelBalance(state?.STELLAR_PUBLICK_KEY, assetCode, assetCodeIssuer);
        if (nonNativeBal.status === false && nonNativeBal.error) {
          const addRequest = {
            tokenSymbole: nonNativeBal.tokenSymbole,
            tokenIssuer: nonNativeBal.tokenIssuer,
            userPublicKey: nonNativeBal.userPublicKey
          }
          setassetTrustRequired(lastAssets => {
            const assetExist = lastAssets.some(
              asset =>
                asset.tokenSymbole === addRequest.tokenSymbole &&
                asset.tokenIssuer === addRequest.tokenIssuer &&
                asset.userPublicKey === addRequest.userPublicKey
            );
            if (assetExist) {
              return lastAssets;
            } else {
              return [...lastAssets, addRequest];
            }
          });
          return { "balance": "0.00" }
        }
        if (nonNativeBal.availableBalance) {
          return { "balance": nonNativeBal?.availableBalance }
        }
      }

    }

  }

  const isValidNumber = (value) => {
    const num = parseFloat(value);
    return !isNaN(num) && num !== 0;
  };
  const handleInputChange = (text) => {
    const replaceComma = text?.toString()?.replace(',', '.');
    const numericText = replaceComma.replace(/[^0-9.]/g, '');
    setmessageError(null);
    setFromAmount(numericText);
    const amount = parseFloat(numericText);
    const isValidAmount = /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/.test(numericText);
    if (numericText && isValidAmount && amount > 0) {
      fetchQuote(fromToken.code, fromToken.issuer, toToken.code, toToken.issuer, numericText);
    }
  };
  // Handle input change and calculate the output amount
  const handleQoutesFeatchRef = useRef();
  useEffect(() => {
    handleQoutesFeatchRef.current = handleQoutesFeatch;
  });

  const fetchQuote = useCallback(
    debounce((fromTokenCode, fromTokenIssuer, toTokenCode, toTokenIssuer, value) => {
      setIsLoading(true)
      handleQoutesFeatchRef.current(fromTokenCode, fromTokenIssuer, toTokenCode, toTokenIssuer, value)
    }, 400),
    []
  );

  const toStellarAsset = (code, issuer) => {
    if (code === "XLM" || code === "native") return StellarSdk.Asset.native();
    return new StellarSdk.Asset(code, issuer);
  };

  const buildAquariusExchangeRes = (aquariusQuote, sourceAmount, fromCode, fromIssuer, toCode, toIssuer) => {
    const rate = parseFloat(IS_TESTNET ? aquariusQuote?.exchangeRate : aquariusQuote.exchangeRate);
    const destinationAmount = rate * parseFloat(sourceAmount);
    if (IS_TESTNET && (aquariusQuote?.status === false || !Number.isFinite(destinationAmount) || destinationAmount <= 0)) {
      return { status: false, error: aquariusQuote?.error || "No Aquarius swap path found" };
    }
    return {
      status: true,
      network: "SDEX (Aquarius)",
      source: {
        code: fromCode,
        issuer: fromIssuer,
        amount: parseFloat(sourceAmount).toFixed(7),
      },
      destination: {
        code: toCode,
        issuer: toIssuer,
        amount: destinationAmount.toFixed(7),
      },
      exchangeRate: {
        rate: `1 ${fromCode} = ${rate.toFixed(7)} ${toCode}`,
        inverse: `1 ${toCode} = ${(1 / rate).toFixed(7)} ${fromCode}`,
      },
      swapDetails: {
        slippageTolerance: aquariusQuote.slippageTolerance,
        minReceived: aquariusQuote.minimumReceived,
      },
    };
  };

  const handleQoutesFeatch = async (
    fromName,
    fromAdd,
    toName,
    toAdd,
    amount
  ) => {
    try {
      setIsLoading(true);

      const soroswapRes = await getSoroswapQuote(
        fromToken,
        toToken,
        amount,
        optionalSlippage
      );

      if (pickBestRoute({ soroswap: soroswapRes })) {
        console.log('Using Soroswap quote');

        setshowReverse(false);
        setexchangeRes(soroswapRes);
        setToAmount(soroswapRes.destination.amount);
        setActiveProvider('Soroswap');

        return;
      }

      console.log(
        'Soroswap unavailable -> checking Aquarius/SDEX'
      );

      const res = await getSwapQuote(
        fromName,
        fromAdd,
        toName,
        toAdd,
        amount
      );

      let aquariusRes = null;

      if (isAquaSwapUse) {
        try {
          const assetIn = toStellarAsset(
            fromName,
            fromAdd
          );

          const assetOut = toStellarAsset(
            toName,
            toAdd
          );

          const aquariusQuote =
            await GetAquariusSwapQuote({
              assetIn,
              assetOut,
              amount,
              slippageBps: Math.round(
                parseFloat(optionalSlippage) * 100
              ),
            });

          aquariusRes = buildAquariusExchangeRes(
            aquariusQuote,
            amount,
            fromName,
            fromAdd,
            toName,
            toAdd
          );

        } catch (err) {
          console.error(
            'error in aquarius quote:',
            err?.message || err
          );

          aquariusRes = null;
        }
      }

      const best = pickBestRoute({ aquarius: aquariusRes, sdex: res });

      if (best) {
        setshowReverse(false);

        setexchangeRes(best.res);

        setToAmount(
          best.res?.destination?.amount
        );

        setActiveProvider(best.provider);

        return;
      }

      setexchangeRes(null);
      setToAmount('');

      CustomInfoProvider.show(
        'Info',
        '!Opps',
        getSafeErrorMessage(
          res?.error,
          'Unable to fetch quotes'
        )
      );

    } catch (error) {
      console.error(
        'Quote fetch error:',
        error?.message || error
      );

      setexchangeRes(null);
      setToAmount('');

    } finally {
      setIsLoading(false);
    }
  };

  const signSoroswapTransaction = async (
    transaction
  ) => {
    const signerMethod = IS_TESTNET ? 'signTransactionForNetwork' : 'signTransaction';
    if (
      !NativeModules?.StellarSigner
        ?.[signerMethod]
    ) {
      throw new Error(
        `NativeModules.StellarSigner.${signerMethod} is unavailable`
      );
    }

    const signerResult = IS_TESTNET
      ? await NativeModules.StellarSigner.signTransactionForNetwork(
          transaction.toXdr(), "testnet"
        )
      : await NativeModules.StellarSigner.signTransaction(
          transaction.toXdr()
        );

    if (
      !signerResult ||
      typeof signerResult.publicKey !== 'string' ||
      typeof signerResult.signature !== 'string'
    ) {
      throw new Error(
        'Native signer returned invalid response'
      );
    }

    const signature = Buffer.from(
      signerResult.signature,
      'base64'
    );

    if (signature.length !== 64) {
      throw new Error(
        'Native signer returned invalid signature'
      );
    }

    transaction.addSignature(
      signerResult.publicKey,
      signature.toString('base64')
    );

    return transaction.toXdr();
  };

  const prepareSoroswapSwap = async (payload, walletAddress) => {
    const prepareResponse = await soroswapPost('/prepare-swap', payload);
    const prepared = prepareResponse?.res ?? prepareResponse;

    if (!prepared?.success || !prepared?.xdr) {
      throw new Error(prepared?.message || 'Soroswap transaction preparation failed');
    }
    if (String(prepared.network).toUpperCase() !== SOROSWAP_NETWORK) {
      throw new Error(`Unsupported Soroswap network: ${prepared.network}`);
    }
    if (prepared.from !== walletAddress || prepared.to !== walletAddress) {
      throw new Error('Prepared transaction wallet mismatch');
    }

    const transaction = StellarSdk.TransactionBuilder.fromXdr(prepared.xdr, SOROSWAP_PASSPHRASE);

    if (!(transaction instanceof StellarSdk.Transaction)) {
      throw new Error('Unsupported Soroswap transaction envelope');
    }
    if (transaction.source !== walletAddress) {
      throw new Error('Transaction source does not match connected wallet');
    }
    if (transaction.signatures.length > 0) {
      throw new Error('Backend returned an already signed transaction');
    }

    const localHash = Buffer.from(transaction.hash()).toString('hex');
    if (
      prepared.transactionHash &&
      prepared.transactionHash.toLowerCase() !== localHash.toLowerCase()
    ) {
      throw new Error('Prepared transaction hash mismatch');
    }

    return { prepared, transaction };
  };

  const restoreArchivedEntries = async (ledgerKeys, walletAddress) => {
    if (!SRBRPC) throw new Error('Soroban RPC URL missing for this network');
    const server = new StellarSdk.rpc.Server(SRBRPC);
    const account = await server.getAccount(walletAddress);

    const restoreTx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: SOROSWAP_PASSPHRASE,
    })
      .setSorobanData(new StellarSdk.SorobanDataBuilder().setReadWrite(ledgerKeys).build())
      .addOperation(StellarSdk.Operation.restoreFootprint({}))
      .setTimeout(120)
      .build();

    const prepared = await server.prepareTransaction(restoreTx);
    if (getArchivedFootprintKeys(prepared).length) {
      throw new Error('Unable to restore archived swap data');
    }

    await signSoroswapTransaction(prepared);

    const sent = await server.sendTransaction(prepared);
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
      throw new Error(`Restoring archived swap data failed (${sent.status})`);
    }

    for (let i = 0; i < 30; i++) {
      const res = await server.getTransaction(sent.hash);
      if (res.status === 'SUCCESS') return sent.hash;
      if (res.status === 'FAILED') throw new Error('Restoring archived swap data failed');
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('Restoring archived swap data timed out. Please try again.');
  };

  const ensureSwapTrustline = async (token, walletAddress) => {
    if (!token?.issuer || (token.code === 'XLM' && !token.issuer)) return null;
    const asset = new StellarSdk.Asset(token.code, token.issuer);

    const server = new StellarSdk.Horizon.Server(STELLAR_URL.URL);
    const account = await server.loadAccount(walletAddress);
    const trusted = account.balances?.some(
      (b) => b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer()
    );
    if (trusted) return null;

    let fee = StellarSdk.BASE_FEE;
    try {
      fee = String(Math.max(Number(StellarSdk.BASE_FEE), Number(await server.fetchBaseFee())));
    } catch {}

    const trustTx = new StellarSdk.TransactionBuilder(account, {
      fee,
      networkPassphrase: SOROSWAP_PASSPHRASE,
    })
      .addOperation(StellarSdk.Operation.changeTrust({ asset }))
      .setTimeout(120)
      .build();

    setSwapPhase('trusting');
    await signSoroswapTransaction(trustTx);
    try {
      const { hash } = await submitWithTimeoutRecovery(server, trustTx);
      setNeedsTrust(false);
      setSwapPhase('swapping');
      return hash;
    } catch (error) {
      const codes = error?.response?.data?.extras?.result_codes;
      console.error('Trustline submit failed:', codes || error?.message);
      throw new Error(
        codes?.transaction === 'tx_insufficient_balance' || codes?.operations?.includes('op_low_reserve')
          ? `Not enough XLM to add a ${asset.getCode()} trustline (0.5 XLM reserve needed)`
          : `Could not add ${asset.getCode()} trustline. Please try again.`
      );
    }
  };

 const executeSoroswap = async () => {
  const walletAddress = state?.STELLAR_PUBLICK_KEY;

  if (!walletAddress) {
    throw new Error('Stellar wallet is not connected');
  }

  const assetIn = getSoroswapContract(fromToken, SOROSWAP_PASSPHRASE);
  const assetOut = getSoroswapContract(toToken, SOROSWAP_PASSPHRASE);

  if (!assetIn || !assetOut) {
    throw new Error('Soroswap token contract is missing');
  }

  if (
    !fromAmount ||
    !Number.isFinite(Number(fromAmount)) ||
    Number(fromAmount) <= 0
  ) {
    throw new Error('Enter a valid swap amount');
  }

  // Same human-readable amount as /quote.
  // Do not convert it to base units.
  const payload = {
    assetIn,
    assetOut,
    amount: String(fromAmount),
    slippageBps: toSoroswapSlippageBps(optionalSlippage),
  };

  const trustlineHash = await ensureSwapTrustline(toToken, walletAddress);

  const PREPARE_ATTEMPTS = trustlineHash ? 4 : 1;
  let prepared;
  let transaction;
  for (let attempt = 1; ; attempt++) {
    try {
      ({ prepared, transaction } = await prepareSoroswapSwap(payload, walletAddress));
      break;
    } catch (error) {
      if (attempt >= PREPARE_ATTEMPTS) throw error;
      console.warn(`Soroswap prepare after new trustline failed (attempt ${attempt}), retrying:`, error?.message);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }

  if (IS_TESTNET && Platform.OS === 'android') {
    const archivedKeys = getArchivedFootprintKeys(transaction);
    if (archivedKeys.length) {
      await restoreArchivedEntries(archivedKeys, walletAddress);
      ({ prepared, transaction } = await prepareSoroswapSwap(payload, walletAddress));
      if (getArchivedFootprintKeys(transaction).length) {
        throw new Error('Some swap data is still archived on the network. Please try again in a moment.');
      }
    }
  }

  // 3. Sign using your existing native signer.
  const signedXdr =
    await signSoroswapTransaction(transaction);

  // 4. Send signed XDR to backend.
  const broadcastResponse = await soroswapPost(
    '/broadcast',
    { signedXdr }
  );

  const result =
    broadcastResponse?.res ?? broadcastResponse;

  // Submitted does not always mean confirmed.
  if (result?.pending) {
    return {
      prepared,
      result,
      pending: true,
    };
  }

  if (
    result?.success !== true ||
    result?.status !== 'SUCCESS'
  ) {
    throw new Error(
      result?.message ||
      result?.error ||
      'Soroswap transaction was not confirmed'
    );
  }

  return {
    prepared,
    result,
    pending: false,
  };
};

  function URLBuilder(
    sourceAssetCode,
    sourceAssetIssuer,
    destinationAssetCode,
    destinationAssetIssuer,
    sourceAmount
  ) {
    console.log(sourceAssetCode,
      sourceAssetIssuer,
      destinationAssetCode,
      destinationAssetIssuer,
      sourceAmount)
    const baseUrl = STELLAR_URL.URL + "/paths/strict-send";
    const isSourceXLM = sourceAssetCode === "XLM";
    const isDestinationXLM = destinationAssetCode === "XLM";
    const query = [];
    if (isSourceXLM) {
      query.push(`source_asset_type=native`);
    } else {
      query.push(`source_asset_type=credit_alphanum4`);
      query.push(`source_asset_code=${encodeURIComponent(sourceAssetCode)}`);
      query.push(`source_asset_issuer=${encodeURIComponent(sourceAssetIssuer)}`);
    }
    query.push(`source_amount=${encodeURIComponent(sourceAmount)}`);
    let destinationAsset;
    if (isDestinationXLM) {
      destinationAsset = "native";
    } else {
      destinationAsset = `${destinationAssetCode}:${destinationAssetIssuer}`;
    }

    query.push(`destination_assets=${encodeURIComponent(destinationAsset)}`);

    const fullUrl = `${baseUrl}?${query.join("&")}`;

    return fullUrl
  }

  async function getSwapQuote(
    sourceAssetCode,
    sourceAssetIssuer,
    destinationAssetCode,
    destinationAssetIssuer,
    sourceAmount,
    slippageTolerance = 0.05
  ) {
    try {
      const url = URLBuilder(sourceAssetCode, sourceAssetIssuer, destinationAssetCode, destinationAssetIssuer, sourceAmount)
      console.log("** LOG **", url);

      const response = await fetch(url);
      const json = await response.json();

      const records = json._embedded?.records;
      if (!records || records.length === 0) {
        return { status: false, error: "No swap paths found for this amount. Try increasing the amount." };
      }

      // Pick best path (first one usually highest return)
      const bestPath = records[0];
      const destinationAmount = parseFloat(bestPath.destination_amount);
      const exchangeRate = destinationAmount / parseFloat(sourceAmount);
      const minReceived = destinationAmount * (1 - slippageTolerance);

      // Format path info (if any)
      const path = bestPath.path.map(asset => {
        return asset.asset_type === "native"
          ? "XLM"
          : `${asset.asset_code}:${asset.asset_issuer}`;
      });

      return {
        status: true,
        network: "Stellar",
        requestUrl: url,
        source: {
          code: sourceAssetCode,
          issuer: sourceAssetIssuer,
          amount: parseFloat(sourceAmount).toFixed(7),
        },
        destination: {
          code: destinationAssetCode,
          issuer: destinationAssetIssuer,
          amount: destinationAmount.toFixed(7),
        },
        exchangeRate: {
          rate: `1 ${sourceAssetCode} = ${exchangeRate.toFixed(7)} ${destinationAssetCode}`,
          inverse: `1 ${destinationAssetCode} = ${(1 / exchangeRate).toFixed(7)} ${sourceAssetCode}`,
        },
        path,
        swapDetails: {
          slippageTolerance: `${(slippageTolerance * 100).toFixed(0)}%`,
          minReceived: minReceived.toFixed(7),
        },
      };

    } catch (error) {
      console.log("Swap quote error:", error);
      return {
        status: false,
        error: error.message || "Unknown error",
      };
    }
  }







  // Swap tokens function
  const swapTokens = () => {
    setmessageError(null);
    const temp = fromToken;
    setFromToken(toToken);
    setToToken(temp);
    setToAmount('');
  };
  
  const handleTokenSelection=(item)=>{
   try {
    if(tokenTypeSelection===0)
    {
      if(IS_TESTNET ? !isSameStellarAsset(toToken, item) : !isSameToken(toToken, item))
      {
        setFromToken(item);
        setTokenModalVisible(false);
        setToAmount('');
        setexchangeRes(null);
        setIsLoading(false);
      }
      else{
       CustomInfoProvider.show("Info","!Opps","The From and To asset tokens cannot be the same.")
      }
      setTokenModalVisible(false);
    }
    if (tokenTypeSelection === 1) {
      if (IS_TESTNET ? !isSameStellarAsset(fromToken, item) : !isSameToken(fromToken, item)) {
        setToToken(item);
        setTokenModalVisible(false);
        setToAmount('');
        setexchangeRes(null);
        setIsLoading(false);
      } else {
       CustomInfoProvider.show("Info","!Opps","The From and To asset tokens cannot be the same.")
      }
      setTokenModalVisible(false);
    }
   } catch (error) {
    console.debug("errr0==",error)
   }
  }


  const renderTokenItem = ({ item }) => {
    const heldBalance = getHeldBalance(item);

    return (
      <TouchableOpacity
        style={[styles.tokenItem, { backgroundColor: theme.cardBg }]}
        onPress={() => { handleTokenSelection(item) }}
      >
        <Image
          source={{ uri: item.icon }}
          style={styles.tokenIcon}
        />
        <View style={styles.tokenInfo}>
          <Text style={[styles.tokenSymbol, { color: theme.headingTx }]}>{item.code}</Text>
          <Text style={[styles.tokenName, { color: theme.inactiveTx }]}>{item.name}</Text>
        </View>
        {heldBalance !== undefined && (
          <Text style={[styles.heldTokenBalance, { color: theme.headingTx }]}>
            {heldBalance}
          </Text>
        )}
      </TouchableOpacity>
    );
  };

  const soroswapPost = async (path, payload) => {
    const normalizedPayload = {
      ...payload,
    };
    if (IS_TESTNET && backendRejectsSlippageBps) delete normalizedPayload.slippageBps;

    let response = await proxyRequest(
      `/v1/soroswap${path}`,
      PPOST,
      normalizedPayload,
      state?.STELLAR_PUBLICK_KEY
    );

    if (
      IS_TESTNET &&
      normalizedPayload.slippageBps !== undefined &&
      isSlippageBpsRejected(response?.err)
    ) {
      backendRejectsSlippageBps = true;
      console.warn(`Soroswap ${path}: backend rejected slippageBps, retrying with its default slippage`);
      delete normalizedPayload.slippageBps;
      response = await proxyRequest(
        `/v1/soroswap${path}`,
        PPOST,
        normalizedPayload,
        state?.STELLAR_PUBLICK_KEY
      );
    }

    if (response?.err?.status) {
      const error = new Error(
        response?.err?.message ||
        response?.message ||
        `Soroswap ${path} failed`
      );
      throw error;
    }

    return response?.data ?? response;
  };


  const getSoroswapQuote = async (
  fromToken,
  toToken,
  amount,
  optionalSlippage
) => {
  try {
    const assetIn = getSoroswapContract(fromToken, SOROSWAP_PASSPHRASE);
    const assetOut = getSoroswapContract(toToken, SOROSWAP_PASSPHRASE);

    if (!assetIn || !assetOut) {
      return null;
    }

    const input = Number(amount);

    if (!Number.isFinite(input) || input <= 0) {
      return null;
    }

    // Backend expects human-readable amount: "0.1"
    const response = await soroswapPost('/quote', {
      assetIn,
      assetOut,
      amount: String(amount),
      slippageBps: toSoroswapSlippageBps(optionalSlippage),
    });

    // Supports both direct and { res: ... } responses.
    const quote = response?.res ?? response;

    return normalizeSoroswapQuote(quote, fromToken, toToken, amount, SOROSWAP_NETWORK);
  } catch (error) {
    console.error(
      'Soroswap quote failed; trying other providers:',
      error?.message || error
    );

    return null;
  }
};

  const handleSwap = async () => {
    if (swapInFlight.current) return;
    swapInFlight.current = true;
    settokenBurn(true);
    setSwapPhase('swapping');
    try {
      if (activeProvider === 'Soroswap') {

        const {prepared,result} = await executeSoroswap();
        if (result?.pending) {
          settokenBurn(false);

          CustomInfoProvider.show(
            'Info',
            'Transaction submitted',
            'Your Soroswap transaction is awaiting confirmation.'
          );

          return;
        }

        const txHash =
          result?.txHash ??
          result?.hash ??
          prepared?.hash;

        if (!txHash) {
          console.warn(
            'Soroswap completed but tx hash missing'
          );
        }

        await ShortTermStorage.syncTx({
          txHash,

          walletAddress:
            state?.STELLAR_PUBLICK_KEY,

          fromAddress:
            state?.STELLAR_PUBLICK_KEY,

          toAddress:
            state?.STELLAR_PUBLICK_KEY,

          provider: 'STELLAR',

          fromChain: 'STR',

          fromToken:
            fromToken.code,

          toChain: 'STR',

          toToken:
            toToken.code,

          amountIn:
            fromAmount?.toString(),

          amountOut:
            exchangeRes
              ?.destination
              ?.amount
              ?.toString(),

          txType: 'Swap',

          fromTokenMetaData:
            fromToken.code,
        });

        CustomInfoProvider.show(
          'success',
          'Transaction successful!'
        );

        settokenBurn(false);

        setTimeout(() => {
          navigation.navigate(
            'Transactions',
            {
              txType: 'STR',
            }
          );
        }, 2000);

        return;
      }

      if (activeProvider === 'Aquarius') {

        const assetIn =
          toStellarAsset(
            fromToken.code,
            fromToken.issuer
          );

        const assetOut =
          toStellarAsset(
            toToken.code,
            toToken.issuer
          );

        const respo =
          await ExecuteAquariusSwap({
            assetIn,
            assetOut,
            amount: fromAmount,
            publicKey:
              state?.STELLAR_PUBLICK_KEY,
            onTrustStart: () => setSwapPhase('trusting'),
            onTrustDone: () => {
              setNeedsTrust(false);
              setSwapPhase('swapping');
            },
          });

        if (respo.status === true) {

          await ShortTermStorage.syncTx({
            txHash: respo.txHash,

            walletAddress:
              state?.STELLAR_PUBLICK_KEY,

            fromAddress:
              state?.STELLAR_PUBLICK_KEY,

            toAddress:
              state?.STELLAR_PUBLICK_KEY,

            provider: 'STELLAR',

            fromChain: 'STR',

            fromToken:
              fromToken.code,

            toChain: 'STR',

            toToken:
              toToken.code,

            amountIn:
              fromAmount?.toString(),

            amountOut:
              exchangeRes
                ?.destination
                ?.amount
                ?.toString(),

            txType: 'Swap',

            fromTokenMetaData:
              fromToken.code,
          });

          CustomInfoProvider.show(
            'success',
            'Transaction successful!'
          );

          settokenBurn(false);

          setTimeout(() => {
            navigation.navigate(
              'Transactions',
              {
                txType: 'STR',
              }
            );
          }, 2000);

        } else {

          throw new Error(
            respo?.error ||
            'Aquarius transaction failed'
          );
        }

        return;
      }

      const respo =
        await AMMSWAPTESTNET(
          fromToken.code,
          fromToken.issuer,
          toToken.code,
          toToken.issuer,
          state?.STELLAR_PUBLICK_KEY,
          fromAmount,
          assetTrustRequired
        );

      if (respo.status === true) {

        await ShortTermStorage.syncTx({
          txHash: respo.txHash,

          walletAddress:
            state?.STELLAR_PUBLICK_KEY,

          fromAddress:
            state?.STELLAR_PUBLICK_KEY,

          toAddress:
            state?.STELLAR_PUBLICK_KEY,

          provider: 'STELLAR',

          fromChain: 'STR',

          fromToken:
            fromToken.code,

          toChain: 'STR',

          toToken:
            toToken.code,

          amountIn:
            fromAmount?.toString(),

          amountOut:
            exchangeRes
              ?.destination
              ?.amount
              ?.toString(),

          txType: 'Swap',

          fromTokenMetaData:
            fromToken.code,
        });

        CustomInfoProvider.show(
          'success',
          'Transaction successful!'
        );

        settokenBurn(false);

        setTimeout(() => {
          navigation.navigate(
            'Transactions',
            {
              txType: 'STR',
            }
          );
        }, 2000);

        return;
      }

      if (
        respo?.error?.result_codes ===
        'op_under_dest_min'
      ) {
        throw new Error(
          'Swap cannot be completed because the amount is too small.'
        );
      }

      throw new Error(
        respo?.error?.message ||
        'Transaction Failed.'
      );

    } catch (error) {

      console.error(
        'Swap execution error:',
        error
      );

      settokenBurn(false);

      CustomInfoProvider.show(
        'error',
        '!Opps',
        getSafeErrorMessage(
          error,
          'Transaction Failed.'
        )
      );
    }
  };


  const theme = state.THEME.THEME ? colors.dark : colors.light;

  const getFilteredTokens = () => {
    let list = ammTokens;

    if (findToken.trim()) {
      const query = findToken.toLowerCase();

      list = list.filter((token) => {
        const code = token.code?.toLowerCase() || '';
        const issuer = token.issuer?.toLowerCase() || '';
        const name = token.name?.toLowerCase() || '';

        return code.includes(query) ||
          issuer.includes(query) ||
          name.includes(query);
      });
    }

    return list.slice().sort((a, b) => {
      const balA = getHeldBalance(a) || 0;
      const balB = getHeldBalance(b) || 0;
      return balB - balA;
    });
  };
  
  return (
    <View style={styles.container}>
        <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : null}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 20}
        style={{ flex: 1, backgroundColor: theme.bg }}
      >
        <ScrollView contentContainerStyle={styles.scrollView} keyboardShouldPersistTaps="always">
          <View style={styles.headerCon}>
            <View style={[styles.activeProviderContainer, { backgroundColor: theme.cardBg }]}>
              <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>
                Swap handled by{' '}
                <Text style={[styles.cardLabel, styles.providerName, { color: theme.headingTx }]}>
                  {activeProvider}
                </Text>
              </Text>
            </View>
            <TouchableOpacity style={[styles.optionContainer, { backgroundColor: theme.cardBg }]} onPress={() => { setIsOptionsVisible(true) }}>
              <Ionicons name="options-sharp" size={25} color={theme.headingTx} />
            </TouchableOpacity>
          </View>
          {/* From Token Input */}
          <View style={[styles.card, { backgroundColor: theme.cardBg }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>You Pay</Text>
              {messageError === null ? <TouchableOpacity style={styles.maxButton} onPress={() => { handleInputChange(fromBal) }}>
                <Text style={styles.maxButtonText}>MAX</Text>
              </TouchableOpacity> : <Text style={[styles.maxButtonText, { color: messageError === "Transaction successful!" ? "green" : "red" }]}>{messageError}</Text>}
            </View>

            <View style={styles.inputContainer}>
              <TextInput
                style={[styles.amountInput, { borderBottomColor: theme.smallCardBorderColor, color: theme.headingTx }]}
                returnKeyType="done"
                placeholder="0.00"
                placeholderTextColor="#8A8A8A"
                keyboardType="decimal-pad"
                value={fromAmount}
                onChangeText={(value) => { handleInputChange(value) }}
              />
              <TouchableOpacity style={[styles.tokenSelector, { backgroundColor: theme.bg }]} onPress={() => { settokenTypeSelection(0), setTokenModalVisible(true), setfindToken("") }}>
                <Image
                  source={{ uri: fromToken.icon }}
                  style={styles.tokenLogo}
                />
                <Text style={[styles.tokenSymbol, { color: theme.headingTx }]}>{fromToken.code}</Text>
                <View style={styles.seprator} />
                <Ionicons name="chevron-down" size={20} color={theme.headingTx} />
              </TouchableOpacity>
            </View>
            <View style={styles.balanceRow}>
              <TouchableOpacity onPress={refreshFromBalance} disabled={refreshingFromBal} style={styles.balanceRefreshBtn}>
                {refreshingFromBal ? (
                  <ActivityIndicator size="small" color={theme.inactiveTx} />
                ) : (
                  <Ionicons name="refresh" size={14} color={theme.inactiveTx} />
                )}
              </TouchableOpacity>
              <Text style={[styles.balanceText, { color: theme.inactiveTx }]}>
                Balance: {isNaN(fromBal) || fromBal === null || fromBal === undefined ? '0.00' : fromBal} {fromToken.code}
              </Text>
            </View>
          </View>

          {/* Swap Button */}
          <TouchableOpacity style={[styles.swapButton, { backgroundColor: theme.bg }]} onPress={swapTokens}>
            <Ionicons name="swap-vertical" size={24} color="#4052D6" />
          </TouchableOpacity>
          {/* To Token Input */}
          <View style={[[styles.card, { backgroundColor: theme.cardBg }], { marginTop: 15 }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>You Get (Estimated)</Text>
            </View>

            <View style={styles.inputContainer}>
              <TextInput
                style={[styles.amountInput, { borderBottomColor: theme.smallCardBorderColor, color: theme.headingTx }]}
                placeholder="0.00"
                placeholderTextColor="#8A8A8A"
                keyboardType="decimal-pad"
                value={toAmount === "NaN" ? "0.0" : toAmount}
                editable={false}
              />
              <TouchableOpacity style={[styles.tokenSelector, { backgroundColor: theme.bg }]} onPress={() => { settokenTypeSelection(1), setTokenModalVisible(true), setfindToken("") }}>
                <Image
                  source={{ uri: toToken.icon }}
                  style={styles.tokenLogo}
                />
                <Text style={[styles.tokenSymbol, { color: theme.headingTx }]}>{toToken.code}</Text>
                <View style={styles.seprator} />
                <Ionicons name="chevron-down" size={20} color={theme.headingTx} />
              </TouchableOpacity>
            </View>
            <View style={styles.balanceRow}>
              <TouchableOpacity onPress={refreshToBalance} disabled={refreshingToBal} style={styles.balanceRefreshBtn}>
                {refreshingToBal ? (
                  <ActivityIndicator size="small" color={theme.inactiveTx} />
                ) : (
                  <Ionicons name="refresh" size={14} color={theme.inactiveTx} />
                )}
              </TouchableOpacity>
              <Text style={[styles.balanceText, { color: theme.inactiveTx }]}>
                Balance: {isNaN(toBal) || toBal === null || toBal === undefined ? '0.00' : toBal} {toToken.code}
              </Text>
            </View>
          </View>

          {/* Swap Details */}
          {exchangeRes !== null ? <View style={[styles.detailsCard, { backgroundColor: theme.cardBg, borderColor: theme.smallCardBorderColor }]}>
            <Text style={[styles.tokenSymbol, { color: theme.headingTx }]}>Swap Details</Text>
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.headingTx }]}>Network</Text>
              <Text style={[styles.detailValue, { color: theme.headingTx }]}>{exchangeRes?.network}</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.headingTx }]}>Exchange Rate</Text>
              <View style={{ flexDirection: "row", alignContent: "center" }}>
                <Text style={[styles.detailValue, { color: theme.headingTx }]}>{showReverse ? exchangeRes?.exchangeRate?.inverse : exchangeRes?.exchangeRate?.rate} </Text>
                <TouchableOpacity onPress={() => { setshowReverse(showReverse ? false : true) }}>
                  <Ionicons name="swap-horizontal" size={19} color={theme.headingTx} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.headingTx }]}>Slippage Tolerance</Text>
              <Text style={[styles.detailValue, { color: theme.headingTx }]}>{`${exchangeRes?.network === "Stellar" ? exchangeRes?.swapDetails?.slippageTolerance ?? "0.5" : optionalSlippage}`}</Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: theme.headingTx }]}>Minimum Received</Text>
              <Text style={[styles.detailValue, { color: theme.headingTx }]}>
                {isNaN(Number(exchangeRes?.swapDetails?.minReceived)) ? "0.00" : exchangeRes?.swapDetails?.minReceived}
              </Text>
            </View>
          </View> : null}

          {/* Swap Button */}
          <TouchableOpacity
            style={[
              styles.swapActionButton,
              // (!fromAmount || parseFloat(fromAmount) <= 0 || parseFloat(fromBal) === 0 || parseFloat(fromAmount) > parseFloat(fromBal)) && styles.disabledButton,
            ]}
            // disabled={!fromAmount || parseFloat(fromAmount) <= 0 || isLoading || tokenBurn || parseFloat(fromBal) === 0 || parseFloat(fromAmount) > parseFloat(fromBal)}
            disabled={isLoading || tokenBurn}
            onPress={() => { handleSwap() }}
          >
            {tokenBurn && swapPhase ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={[styles.swapActionButtonText, { marginLeft: 8 }]}>
                  {swapPhase === 'trusting' ? 'Trusting...' : 'Swapping...'}
                </Text>
              </View>
            ) : isLoading || tokenBurn ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.swapActionButtonText}>{needsTrust ? 'Trust & Swap' : 'Swap Tokens'}</Text>
            )}
          </TouchableOpacity>

          <Modal
        animationType="slide"
        transparent={true}
        visible={tokenModalVisible}
        onRequestClose={() => setTokenModalVisible(false)}
      >
        <TouchableOpacity
              style={styles.modalContainer}
              activeOpacity={1}
              onPress={() => setTokenModalVisible(false)}
            >
          <View style={[styles.modalContent,{backgroundColor:theme.bg}]}>
            <View style={styles.modalHandle} />
            
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle,{color:theme.headingTx}]}>Select a token</Text>
              <TouchableOpacity onPress={() => setTokenModalVisible(false)}>
                <MaterialIcons name="close" size={24} color={theme.headingTx} />
              </TouchableOpacity>
              </View>
                <View style={[styles.findContainer, { borderColor: theme.inactiveTx }]}>
                  <Ionicons
                    name="search"
                    size={20}
                    color={theme.headingTx}
                    style={styles.findIcon}
                  />
                  <TextInput
                    style={[styles.findInput, { color: theme.headingTx }]}
                    placeholder="Search tokens..."
                    placeholderTextColor={theme.inactiveTx}
                    value={findToken}
                    onChangeText={setfindToken}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>
                <FlatList
                  data={getFilteredTokens()}
                  renderItem={renderTokenItem}
                  keyExtractor={item => item.id}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="always"
                  ListEmptyComponent={
                    findToken.trim() ? (
                      <View style={styles.emptyContainer}>
                        <Ionicons
                          name="warning"
                          size={48}
                          color={theme.headingTx}
                        />
                        <Text style={[styles.emptyText, {
                          color: theme.headingTx
                        }]}>
                          No tokens found for "{findToken}"
                        </Text>
                      </View>
                    ) : null
                  }
                />
              </View>
            </TouchableOpacity>
          </Modal>

          <Modal
            animationType="slide"
            transparent={true}
            visible={isOptionsVisible}
            onRequestClose={() => setIsOptionsVisible(false)}
          >
            <TouchableOpacity
              style={styles.modalContainer}
              activeOpacity={1}
              onPress={() => setIsOptionsVisible(false)}
            >
              <TouchableOpacity
                activeOpacity={1}
                onPress={() => { }}
                style={[styles.modalContent, { backgroundColor: theme.bg, height: '60%', }]}
              >
                <View style={styles.modalHandle} />
                <View style={styles.modalHeader}>
                  <Text style={[styles.modalTitle, { color: theme.headingTx, fontSize: 19 }]}>Swap settings</Text>
                  <TouchableOpacity style={[styles.optionContainer, { backgroundColor: theme.cardBg }]} onPress={() => setIsOptionsVisible(false)}>
                    <MaterialIcons name="close" size={24} color={theme.headingTx} />
                  </TouchableOpacity>
                </View>
                <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>Liquidity source</Text>
                <View style={[styles.infoCon, { backgroundColor: theme.cardBg }]}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Image source={{ uri: "https://aqua.network/assets/img/aqua-logo.png" }} width={41} height={40} />
                    <View style={{ marginLeft: wp(2) }}>
                      <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>Aquarius AMM</Text>
                      <Text style={[styles.cardLabel, { color: theme.inactiveTx, fontSize: 12 }]}>Use Aquarius if better rate available</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    onPress={() => setIsAquaSwapUse(prev => !prev)}
                    style={[styles.toggleCon, { backgroundColor: isAquaSwapUse ? 'green' : 'gray' }]}
                  >
                    <View style={[styles.toggleView, { alignSelf: isAquaSwapUse ? 'flex-end' : 'flex-start' }]} />
                  </TouchableOpacity>
                </View>
                <Text style={[styles.cardLabel, { color: theme.inactiveTx }]}>Slippage tolerance</Text>
                <View style={{ flexDirection: "row", marginVertical: hp(1.5) }}>
                  {slippageScale.map((item, index) => {
                    return (
                      <TouchableOpacity
                        key={index}
                        style={[styles.slippageCon, { backgroundColor: theme.cardBg, borderWidth: optionalSlippage === item.key ? 2 : 0 }]}
                        onPress={() => { setOptionalSlippage(item?.key) }}
                      >
                        <Text style={[styles.tokenSymbol, { color: theme.headingTx }]}>{item?.key}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
                <Text style={[styles.cardLabel, { color: theme.inactiveTx, fontWeight: "400" }]}>Your swap will fail if the exchange rate moves against you by more than your selected slippage tolerance before the transaction is confirmed. Increasing the slippage tolerance can improve the chances of success, but you may receive a less favorable exchange rate.</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </Modal>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    height: "100%",
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  scrollView: {
    padding: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  card: {
    borderRadius: 20,
    padding: 10,
    marginBottom: 16,
    marginHorizontal: wp(1.5)
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cardLabel: {
    fontSize: 16,
    fontWeight: "500"
  },
  balanceText: {
    color: '#BBBBBB',
    fontSize: 14,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
  },
  balanceRefreshBtn: {
    padding: 4,
    marginRight: 4,
  },
  inputContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 8,
  },
  tokenSelector: {
    width: wp(32),
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingVertical: 15,
    paddingHorizontal: 15,
  },
  tokenLogo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    marginRight: 8,
  },
  tokenSymbol: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
  amountInput: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '600',
    textAlign: "left",
    paddingVertical: 8,
    paddingHorizontal: 1,
    borderBottomWidth: 1,
    width: wp(50)
  },
  maxButton: {
    alignSelf: 'flex-end',
    backgroundColor: '#4052D6',
    paddingHorizontal: 19,
    paddingVertical: 8,
    borderRadius: 8,
  },
  maxButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 12,
  },
  swapButton: {
    alignSelf: 'center',
    marginVertical: -24,
    zIndex: 1,
    position: "relative",
    borderRadius: 20,
    width: 50,
    height: 50,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    borderColor: "#4052D6",
    borderWidth: 1
  },
  detailsCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    padding: 16,
    marginTop: 16,
    marginBottom: 24,
    marginHorizontal: wp(2.5),
    borderWidth: 1
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 8,
  },
  detailLabel: {
    color: '#BBBBBB',
    fontSize: 14,
  },
  detailValue: {
    color: '#FFFFFF',
    fontSize: 14,
  },
  swapActionButton: {
    backgroundColor: "#4052D6",
    borderRadius: 16,
    marginBottom: 16,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapActionButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
  },
  disabledButton: {
    opacity: 0.5,
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.1)',
  },
  modalContent: {
    backgroundColor: '#1E1E1E',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    height: '70%',
  },
  modalHandle: {
    width: 40,
    height: 5,
    backgroundColor: '#666',
    borderRadius: 3,
    alignSelf: 'center',
    marginBottom: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  tokenItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    marginBottom: 5,
    paddingHorizontal: 10,
    borderRadius: 10
  },
  tokenIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  tokenInfo: {
    flex: 1,
    marginLeft: 12,
  },
  tokenSymbol: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  tokenName: {
    fontSize: 14,
    color: '#999',
  },
  tokenBalance: {
    fontSize: 16,
    color: '#FFFFFF',
  },
  seprator: {
    marginHorizontal: wp(1),
    height: hp(3)
  },
  findContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  heldTokenBalance: {
    fontSize: 14,
    fontWeight: '600',
  },
  findIcon: {
    marginRight: 8,
  },
  findInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 4,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
  },
  emptyText: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  headerCon: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: hp(1),
    marginHorizontal: wp(1.5)
  },
  optionContainer: {
    borderRadius: 30,
    padding: 10,
  },
  activeProviderContainer: {
    alignItems: "center",
    width: wp(60),
    borderRadius: 15,
    padding: 10,
    justifyContent: "center"
  },
  infoCon: {
    flexDirection: "row",
    borderRadius: 10,
    padding: 10,
    marginVertical: hp(1.3),
    alignItems: "center",
    justifyContent: "space-between"
  },
  toggleCon: {
    padding: 2,
    justifyContent: 'center',
    width: 44,
    height: 26,
    borderRadius: 13,
  },
  toggleView: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#fff',
  },
  slippageCon: {
    alignItems: 'center',
    justifyContent: "center",
    height: hp(4),
    width: wp(14),
    borderRadius: 10,
    marginRight: wp(2),
    borderColor: "#4052D6"
  },
});

export default AMMSwap;
