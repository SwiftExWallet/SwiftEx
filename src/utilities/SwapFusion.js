import { NativeModules, Platform } from 'react-native';
import { PGET, PPOST, proxyRequest } from '../Dashboard/exchange/crypto-exchange-front-end-main/src/api';
import { ethers } from 'ethers';
import { CHAINS, isNativeTokenAddress, NativeESCROWAddress } from './TokenUtils';
import CustomInfoProvider from '../Dashboard/exchange/crypto-exchange-front-end-main/src/components/CustomInfoProvider';
import ShortTermStorage from './ShortTermStorage';
import Web3 from 'web3';
import { ensureFusionAllowance } from './FusionAllowance';
import { fustionEvmTxManager } from './evmTxManager';
import { getSafeErrorMessage } from './errorSanitizer';
import { ENVIRONMENT } from '../Dashboard/constants';
import { assertFusionOrder, assertNativeOrderTx, readNativeOrder } from './swapGuard';

const ACCEPTED_ORDER_STATUSES = ['filled', 'executed', 'completed', 'partially_filled', 'pending'];

export const isFusionOrderAccepted = async (chain, orderHash, attempts = 3) => {
    if (!orderHash) return false;
    for (let i = 0; i < attempts; i++) {
        try {
            const { res, err } = await proxyRequest(
                `/v1/swap/1inch/orderStatus?chain=${encodeURIComponent(chain)}&orderHash=${encodeURIComponent(orderHash)}&swapProvider=ONEINCH_FUSION`,
                PGET
            );
            const status = String(res?.status ?? res?.data?.status ?? res?.order?.status ?? '').toLowerCase();
            if (!err?.status && ACCEPTED_ORDER_STATUSES.includes(status)) return true;
        } catch (e) {
            console.info('[isFusionOrderAccepted] status check failed:', e?.message);
        }
        if (i < attempts - 1) await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
};

export const GetFusionSwapQuote = async (fromBlockchain, fromTokenAddress, toBlockchain, toTokenAddress, amount, walletAddress, fromSymbol, toSymbol) => {
    try {
        const response = await proxyRequest('/v1/swap/1inch/fusion-plus/getSwapQuote', PPOST, {
            srcChain: fromBlockchain,
            dstChain: toBlockchain,
            srcTokenAddress: fromTokenAddress === isNativeTokenAddress ? "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" : fromTokenAddress,
            dstTokenAddress: toTokenAddress === isNativeTokenAddress ? "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" : toTokenAddress,
            amount: amount,
            walletAddress: walletAddress
        });

        if (response.err?.status) {
            return { status: false, error: response.err.message };
        }

        return {
            status: true,
            response: {
                provider: "Fusion-Plus",
                rate: parseFloat(response.res.presets["fast"].auctionStartAmount) / parseFloat(response.res.srcTokenAmount),
                feeTire: "",
                networkFee: response.res.presets["fast"].costInDstToken,
                outputAmount: response.res.presets["fast"].auctionStartAmount,
                minimumReceive: response.res.presets["fast"].auctionEndAmount,
                time: response.res.presets["fast"].auctionDuration,
                fromToken: fromSymbol,
                toToken: toSymbol,
                fromChain: fromBlockchain,
                toChain: toBlockchain,
                isFullNull: false,
                response: response.res
            },
            suggestSlippage: []

        };
    } catch (error) {
        return { status: false, error: getSafeErrorMessage(error, 'Failed to get quote.') };
    }
};

const PripareFusionSwap = async (quoteId, walletAddress, txCount = 1) => {
    try {
        const response = await proxyRequest('/v1/swap/1inch/buildFusionPlusOrder', PPOST, {
            quoteId: quoteId,
            walletAddress: walletAddress,
            secretCount: txCount
        });
        if (response.err?.status) {
            return { status: false, error: response.err.message };
        }
        return { status: true, response: response.res };
    } catch (error) {
        return { status: false, error: getSafeErrorMessage(error, 'Failed to prepare swap.') };
    }
};

export async function PerformeFusionSwap(quoteId, state, fromToken, toToken, amount, qouteInfo) {
    try {
        const responses = await PripareFusionSwap(quoteId, state?.wallet?.address, qouteInfo.presets["fast"].secretsCount);
        if (responses.status === false) {
            const safeRouteError = getSafeErrorMessage(responses.error, "Route confirmation failed.");
            CustomInfoProvider.show("error", "!Opps", safeRouteError);
            return {
                status: false,
                error: safeRouteError
            };
        }

        const { primaryType, types, domain, message } =responses.response.typedData;
        // Refuse to sign a backend-built order that sells a different token/amount or
        // isn't for this wallet. (Dst-side receiver lives in the extension and is not
        // checked here.)
        try {
            assertFusionOrder(responses.response.typedData, {
                wallet: state?.wallet?.address,
                fromToken,
                toToken,
                amountWei: ethers.utils.parseUnits(amount, fromToken?.decimals),
                chainId: ENVIRONMENT === "TESTNET" ? domain?.chainId : fromToken.chainId,
                crossChain: true,
                skipContractCheck: ENVIRONMENT === "TESTNET",
            });
        } catch (guardError) {
            CustomInfoProvider.show("error", "!Opps", guardError.message);
            return { status: false, error: guardError.message };
        }
        let finalTypes = types;
        let finalMessage = message;

        if (ENVIRONMENT === "TESTNET") {
            finalTypes = {
                ...types,
                EIP712Domain: types?.EIP712Domain || [
                    {
                        name: "name",
                        type: "string",
                    },
                    {
                        name: "version",
                        type: "string",
                    },
                    {
                        name: "chainId",
                        type: "uint256",
                    },
                    {
                        name: "verifyingContract",
                        type: "address",
                    },
                ],
            };

            if (
                finalTypes?.Order &&
                message?.maker &&
                !finalTypes.Order.some((item) => item.name === "maker")
            ) {
                finalTypes = {
                    ...finalTypes,
                    Order: [
                        ...finalTypes.Order,
                        {
                            name: "maker",
                            type: "address",
                        },
                    ],
                };
            }
        }
        const typedDataJson = JSON.stringify({primaryType,types: finalTypes,domain,message: finalMessage});
        const signingChain =ENVIRONMENT === "TESTNET"? "bsc": fromToken.chain.toLowerCase();
        const result = await NativeModules.TransactionSigner.signTypedData(signingChain,state?.wallet?.address,typedDataJson);
        if(ENVIRONMENT === "TESTNET"){
            const submitResult = await proxyRequest("/v1/swap/1inch/submitFusionPlusOrder", 
                PPOST, {
                chain: fromToken.chain==="BNB"?"BSC":fromToken.chain,
                toChain: toToken.chain==="BNB"?"BSC":toToken.chain,
                order: message,
                signature: result.signature,
                extension: responses.response.extension,
                quoteId: quoteId,
                orderHash: responses?.response?.orderHash
            });
            if (submitResult.err) {
                const safeSubmitError = getSafeErrorMessage(submitResult.err.message, "Swap failed");
                CustomInfoProvider.show("error", "!Opps", safeSubmitError);
                return {
                    status: false,
                    error: safeSubmitError
                };
            } else {
                await ShortTermStorage.syncTx({
                    quoteId: quoteId,
                    txHash: responses?.response?.orderHash,
                    walletAddress: state?.wallet?.address,
                    fromAddress: state?.wallet?.address,
                    toAddress: state?.wallet?.address,
                    provider: "ONEINCH_FUSION_PLUS",
                    fromChain: fromToken.chain==="BNB"?"BSC":fromToken.chain,
                    fromToken: fromToken.symbol,
                    toChain: toToken.chain==="BNB"?"BSC":toToken.chain,
                    toToken: toToken.symbol,
                    amountIn: amount,
                    amountOut: ethers.utils.formatUnits(qouteInfo?.outputAmount||qouteInfo.dstTokenAmount, toToken?.decimals),
                    txType: "Swap",
                    fromTokenMetaData:fromToken.address
                })
                CustomInfoProvider.show("success", "Hurray", "Swap successful!");
                return {
                    status: true,
                    error: "Swap initiated successfully."
                };
            }
        
        }else{
        const resuleOfAllowance = await ensureFusionAllowance(fromToken.address, state?.wallet?.address, ethers.utils.parseUnits(amount, fromToken?.decimals).toString(), fromToken.chain, fromToken.chainId);
        if (resuleOfAllowance.status === true) {
            const submitResult = await proxyRequest("/v1/swap/1inch/submitFusionPlusOrder", 
                PPOST, {
                chain: fromToken.chain==="BNB"?"BSC":fromToken.chain,
                toChain: toToken.chain==="BNB"?"BSC":toToken.chain,
                order: message,
                signature: result.signature,
                extension: responses.response.extension,
                quoteId: quoteId,
                orderHash: responses?.response?.orderHash,
            });
            if (submitResult.err) {
                const safeSubmitError = getSafeErrorMessage(submitResult.err.message, "Swap failed");
                CustomInfoProvider.show("error", "!Opps", safeSubmitError);
                return {
                    status: false,
                    error: safeSubmitError
                };
            } else {
                await ShortTermStorage.syncTx({
                    quoteId: quoteId,
                    txHash: responses?.response?.orderHash,
                    walletAddress: state?.wallet?.address,
                    fromAddress: state?.wallet?.address,
                    toAddress: state?.wallet?.address,
                    provider: "ONEINCH_FUSION_PLUS",
                    fromChain: fromToken.chain==="BNB"?"BSC":fromToken.chain,
                    fromToken: fromToken.symbol,
                    toChain: toToken.chain==="BNB"?"BSC":toToken.chain,
                    toToken: toToken.symbol,
                    amountIn: amount,
                    amountOut: ethers.utils.formatUnits(qouteInfo?.outputAmount||qouteInfo.dstTokenAmount, toToken?.decimals),
                    txType: "Swap",
                    fromTokenMetaData:fromToken.address
                })
                CustomInfoProvider.show("success", "Hurray", "Swap successful!");
                return {
                    status: true,
                    error: "Swap initiated successfully."
                };
            }
        } else {
            const safeAllowanceError = getSafeErrorMessage(resuleOfAllowance.error, "Swap fail");
            CustomInfoProvider.show("error", "!Opps", safeAllowanceError);
            return {
                status: false,
                error: safeAllowanceError
            };
        }
        }
    } catch (error) {
        return {
            status: false,
            error: getSafeErrorMessage(error, "Swap failed. Please try again.")
        };
    }
}

const PripareFusionPlusNativeSwap = async (fromBlockchain,toBlockchain,fromTokenAddress,toTokenAddress, walletAddress,amount ) => {
    try {
        const response = await proxyRequest('/v1/swap/1inch/buildFusionPlusNativeOrder', PPOST, {
            srcChain: fromBlockchain==="BNB"?"BSC":fromBlockchain,
            dstChain: toBlockchain==="BNB"?"BSC":toBlockchain,
            srcTokenAddress: fromTokenAddress === isNativeTokenAddress ? NativeESCROWAddress : fromTokenAddress,
            dstTokenAddress: toTokenAddress === isNativeTokenAddress ? NativeESCROWAddress : toTokenAddress,
            amount: amount.toString(),
            walletAddress: walletAddress
        });
        if (response.err?.status) {
            return { status: false, error: response.err.message };
        }
        return { status: true, response: response.res };
    } catch (error) {
        return { status: false, error };
    }
};

// The order extension as 1inch has it (order status, proxied by the backend). The order
// was submitted to 1inch while building, but status can lag briefly, so retry.
// Callers must verify it with assertNativeOrderTx; this only fetches.
const fetchFusionOrderExtension = async (chain, orderHash, attempts = 5) => {
    for (let i = 0; i < attempts; i++) {
        try {
            const { res } = await proxyRequest(
                `/v1/swap/1inch/orderStatus?chain=${encodeURIComponent(chain)}&orderHash=${encodeURIComponent(orderHash)}&swapProvider=ONEINCH_FUSION`,
                PGET
            );
            const extension = res?.extension ?? res?.data?.extension ?? res?.order?.extension;
            if (typeof extension === 'string' && extension.length > 2) return extension;
        } catch (e) {
            console.info('[fetchFusionOrderExtension] status check failed:', e?.message);
        }
        if (i < attempts - 1) await new Promise((r) => setTimeout(r, 2000));
    }
    return undefined; // assertNativeOrderTx then blocks: "order is missing its extension"
};

// minTakingAmount: the minimum shown to the user; required for same-chain swaps.
export async function PerformeFusionPlusNativeSwap(state, fromToken, toToken, amount, minTakingAmount) {
    try {
        const fusionPlusNative = await PripareFusionPlusNativeSwap(fromToken.chain, toToken.chain, fromToken.address, toToken.address, state?.wallet?.address,ethers.utils.parseUnits(amount, fromToken?.decimals));
        if (fusionPlusNative.status === false) {
            const safeNativeRouteError = getSafeErrorMessage(fusionPlusNative.error, "Route confirmation failed.");
            CustomInfoProvider.show("error", "!Opps", safeNativeRouteError);
            return {
                status: false,
                error: safeNativeRouteError
            };
        }
        const chainName = fromToken.chain;
        const fromAddress = state?.wallet?.address;
        const txData = fusionPlusNative.response.transaction.data;
        const toAddress = fusionPlusNative.response.transaction.to;
        const amountInWei = fusionPlusNative.response.transaction.value || "0";
        const orderHash = fusionPlusNative.response.orderHash;
        const srcChain = fromToken.chain === "BNB" ? "BSC" : fromToken.chain;
        const crossChain = fromToken.chain !== toToken.chain;
        // 0. The backend builds native orders from a fresh quote, so the order can pay less
        //    than the minimum the user was shown. Product decision (2026-11-20): accept the
        //    order's own amount, with no limit on the drop. Wallet, token, receiver and
        //    extension checks below still apply.
        let acceptedMinimum = minTakingAmount;
        if (!crossChain && minTakingAmount != null) {
            const draft = readNativeOrder(fusionPlusNative.response.transaction);
            if (ethers.BigNumber.from(draft.takingAmount).lt(ethers.BigNumber.from(minTakingAmount))) {
                acceptedMinimum = draft.takingAmount;
            }
        }
        const guardOpts = {
            chainId: fromToken.chainId,
            amountWei: ethers.utils.parseUnits(amount, fromToken?.decimals),
            wallet: fromAddress,
            toToken,
            crossChain,
            minTakingAmount: acceptedMinimum,
        };

        // 1. Check everything that doesn't need the fee extension. Only deposit to a known
        //    order contract, only the amount the user entered, only for an order that pays
        //    the user's wallet.
        const checked = assertNativeOrderTx(fusionPlusNative.response.transaction, {
            ...guardOpts,
            extension: fusionPlusNative.response.extension,
            allowMissingExtension: true,
        });

        // 2. Record the order. The backend looks it up by hash for status and for
        //    submitFusionPlusNativeOrder, so it must exist before either is called.
        const q = fusionPlusNative.response.quote || {};
        const outRaw = crossChain ? q.dstTokenAmount : q.toTokenAmount;
        const stored = await ShortTermStorage.syncTx({
            quoteId: q.quoteId ? q.quoteId : "null",
            txHash: orderHash,
            walletAddress: fromAddress,
            fromAddress: fromAddress,
            toAddress: fromAddress,
            provider: "ONEINCH_FUSION",
            fromChain: srcChain,
            fromToken: fromToken.symbol,
            toChain: toToken.chain === "BNB" ? "BSC" : toToken.chain,
            toToken: toToken.symbol,
            amountIn: amount,
            amountOut: outRaw ? ethers.utils.formatUnits(outRaw, toToken?.decimals) : amount,
            txType: "Swap",
            fromTokenMetaData: fromToken.address
        });
        if (stored?.status !== true) {
            throw new Error("Could not record the swap. Nothing was sent; please try again.");
        }

        // 3. Fee order: fetch its extension from 1inch (via orderStatus) and verify it.
        //    The extension is bound to the order by its salt, so a substituted one fails.
        if (checked?.needsExtension) {
            const extension = await fetchFusionOrderExtension(srcChain, orderHash);
            assertNativeOrderTx(fusionPlusNative.response.transaction, { ...guardOpts, extension });
        }

        console.info(`Initiating transaction via Native Signer on ${chainName}...`);
        const result = await fustionEvmTxManager(
            chainName,
            fromAddress,
            amountInWei,
            toAddress,
            txData
        );

        if (!result.status) {
            console.info(`${chainName} Transaction Failed:`, result.error);
            throw new Error(result.error)
        } 
        console.info(`${chainName} Transaction Success:`, result.txResponse);

        const submitResult = await proxyRequest("/v1/swap/1inch/submitFusionPlusNativeOrder",
            PPOST, {
            orderHash,
            txHash: result.txResponse.hash,
            srcChain
        });
        if (submitResult.err) {
            // The deposit is already on-chain at this point.
            const safeNativeSubmitError = getSafeErrorMessage(
                submitResult.err.message,
                "Your deposit was sent, but the swap could not be confirmed. Check Transactions before retrying."
            );
            CustomInfoProvider.show("error", "!Opps", safeNativeSubmitError);
            return {
                status: false,
                error: safeNativeSubmitError
            };
        } else {
            CustomInfoProvider.show("success", "Hurray", "Swap successful!");
            return {
                status: true,
                error: "Swap initiated successfully."
            };
        }
    } catch (error) {
        return {
            status: false,
            error: getSafeErrorMessage(error, "Swap failed. Please try again.")
        };
    }
}
