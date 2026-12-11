import * as StellarSdk from '@stellar/stellar-sdk/axios';
import { AQUARIUS_BASE_API, ENVIRONMENT, SRB_MAINNET_ROUTER, SRB_RPC_URL, STELLAR_URL } from '../../../../../constants';
import { NativeModules } from 'react-native';
const networkPassphrase =ENVIRONMENT === "TESTNET"? StellarSdk.Networks.TESTNET: StellarSdk.Networks.PUBLIC;
function assetContractId(asset, passphrase) {
    return asset.contractId(passphrase);
}

function toStroops(humanAmount) {
    return Math.round(parseFloat(humanAmount) * 1e7).toString();
}

async function fetchRoute({ assetIn, assetOut, amount, networkPassphrase, }) {
    const response = await fetch(`${AQUARIUS_BASE_API}/find-path/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                token_in_address: assetIn.contractId(networkPassphrase),
                token_out_address: assetOut.contractId(networkPassphrase),
                amount: amount.toString(),
            }),
        }
    );
    const route = await response.json();
    if (!response.ok || !route.success) {
        throw new Error('No swap path found');
    }
    return route;
}

function calcMinimumReceived(routeAmount, slippageBps) {
    const bpsDenominator = 10000n;
    const slippageFactor = bpsDenominator - BigInt(slippageBps);
    return (BigInt(routeAmount) * slippageFactor) / bpsDenominator;
}

async function submitWithTimeoutRecovery(horizon, signedTx, { attempts = 10, intervalMs = 2000 } = {}) {
    const txHash = Buffer.from(signedTx.hash()).toString('hex');

    try {
        const response = await horizon.submitTransaction(signedTx);
        return { id: response.id ?? txHash, hash: txHash, response };
    } catch (submitErr) {
        const status = submitErr?.response?.status;
        const isTimeoutLike =
            status === 504 ||
            status === 502 ||
            status === 503 ||
            submitErr?.message?.toLowerCase().includes('timeout') ||
            submitErr?.message?.toLowerCase().includes('network');

        if (!isTimeoutLike) {
            throw submitErr;
        }

        console.warn(`Submit returned ${status ?? 'network error'}; polling by hash instead of failing: ${txHash}`);

        let confirmed = null;
        for (let i = 0; i < attempts; i++) {
            try {
                confirmed = await horizon.transactions().transaction(txHash).call();
                if (confirmed) break;
            } catch (e) {
                // not found yet (404) or transient - wait and retry
            }
            await new Promise((resolve) => setTimeout(resolve, intervalMs));
        }

        if (!confirmed) {
            throw new Error(`STATUS_UNKNOWN: transaction not confirmed after ${attempts} polls — check manually: ${txHash}`);
        }

        if (confirmed.successful === false) {
            throw new Error(`Transaction failed on-chain (hash ${txHash}): ${JSON.stringify(confirmed.result_xdr ?? confirmed)}`);
        }

        return { id: confirmed.id ?? txHash, hash: txHash, response: confirmed };
    }
}

async function GetAquariusSwapQuote({ assetIn, assetOut, amount, slippageBps = 100 }) {
    try {
        const amountStr = toStroops(amount);
        const route = await fetchRoute({ assetIn, assetOut, amount: amountStr,networkPassphrase });

        const inHuman = parseFloat(amount);
        const outHuman = route.amount / 1e7;
        const minimumReceived = calcMinimumReceived(route.amount, slippageBps);

        return {
            status: true,
            network: 'stellar',
            exchangeRate: (outHuman / inHuman).toFixed(7),
            slippageTolerance: `${(slippageBps / 100).toFixed(2)}%`,
            minimumReceived: (Number(minimumReceived) / 1e7).toFixed(7),
            output: outHuman
        };
    } catch (error) {
        console.error("error in GetAquariusSwapQuote:", error);
        return {
            status: false,
            network: 'stellar',
            exchangeRate: null,
            slippageTolerance: null,
            minimumReceived: null,
            output: null
        };
    }
}

async function ExecuteAquariusSwap({
    publicKey,
    assetIn,
    assetOut,
    amount,
    slippageBps = 100,
    baseFeeStroops = '600000',
    onTrustStart,
    onTrustDone,
}) {
    if (!assetIn) throw new Error('assetIn is required');
    if (!assetOut) throw new Error('assetOut is required');
    if (!amount) throw new Error('amount is required');
    if (!publicKey) throw new Error('publicKey is required');

    const horizonUrl = STELLAR_URL.URL;
    const rpcUrl = SRB_RPC_URL;
    const router = SRB_MAINNET_ROUTER;

    if (!horizonUrl) throw new Error('HORIZON_URL missing');
    if (!rpcUrl) throw new Error('SRB_RPC_URL missing');
    if (!router) throw new Error('SRB_MAINNET_ROUTER missing');

    try {
        const horizon = new StellarSdk.Horizon.Server(horizonUrl);
        const soroban = new StellarSdk.rpc.Server(rpcUrl);
        const amountStr = toStroops(amount);
        const route = await fetchRoute({ assetIn, assetOut, amount: amountStr, networkPassphrase});
        const outMinValue = calcMinimumReceived(route.amount, slippageBps);
        let account = await horizon.loadAccount(publicKey);

        function isTrusted(asset, acct) {
            if (asset.isNative()) return true;
            return acct.balances.some(
                (b) => b.asset_code === asset.code && b.asset_issuer === asset.issuer
            );
        }

        if (!isTrusted(assetIn, account)) {
            throw new Error(
                `Trustline missing for ${assetIn.code}:${assetIn.issuer}.`
            );
        }

        let available;
        if (assetIn.isNative()) {
            const nativeLine = account.balances.find((b) => b.asset_type === 'native');
            available = nativeLine ? parseFloat(nativeLine.balance) : 0;
        } else {
            const balanceLine = account.balances.find(
                (b) => b.asset_code === assetIn.code && b.asset_issuer === assetIn.issuer
            );
            if (!balanceLine) {
                throw new Error(`No balance line found for ${assetIn.code}:${assetIn.issuer}.`);
            }
            available = parseFloat(balanceLine.balance);
        }
        const required = Number(amountStr) / 1e7;
        if (available < required) {
            throw new Error(
                `Insufficient ${assetIn.code} balance: available ${available}, required ${required}.`
            );
        }

        if (!isTrusted(assetOut, account)) {
            onTrustStart?.();
            const trustTx = new StellarSdk.TransactionBuilder(account, {
                fee: baseFeeStroops,
                networkPassphrase
                })
                .addOperation(StellarSdk.Operation.changeTrust({asset: assetOut}))
                .setTimeout(300)
                .build();

            const signedTrust =await (ENVIRONMENT === "TESTNET" ? NativeModules.StellarSigner.signTransactionForNetwork(trustTx.toXdr(), "testnet") : NativeModules.StellarSigner.signTransaction(trustTx.toXdr()));
            const signedXDR = signedTrust?.signedXDR;
            if (!signedXDR || typeof signedXDR !== "string") {
                throw new Error("Invalid signed XDR");
            }
            const signedTransaction =StellarSdk.TransactionBuilder.fromXdr(signedXDR,networkPassphrase);
            await submitWithTimeoutRecovery(horizon,signedTransaction);
            onTrustDone?.();
            account = await horizon.loadAccount(publicKey);
        }

        const swapTxBuilder = new StellarSdk.TransactionBuilder(account, {
            fee: baseFeeStroops,
            networkPassphrase,
        });

        let swapTx = swapTxBuilder
            .addOperation(
                new StellarSdk.Contract(router).call(
                    'swap_chained',
                    new StellarSdk.Address(publicKey).toScVal(),
                    StellarSdk.xdr.ScVal.fromXdr(route.swap_chain_xdr, 'base64'),
                    new StellarSdk.Address(assetContractId(assetIn, networkPassphrase)).toScVal(),
                    StellarSdk.nativeToScVal(amountStr, { type: 'u128' }),
                    StellarSdk.nativeToScVal(outMinValue, { type: 'u128' }),
                )
            )
            .setTimeout(300)
            .build();

        swapTx = await soroban.prepareTransaction(swapTx);

        const txXDR = swapTx.toXdr();
        const signedTx = await (ENVIRONMENT === "TESTNET" ? NativeModules.StellarSigner.signTransactionForNetwork(txXDR, "testnet") : NativeModules.StellarSigner.signTransaction(txXDR));
        const signedXDR = signedTx?.signedXDR;
        if (!signedXDR || typeof signedXDR !== "string") {
            throw new Error("Invalid signed XDR");
        }
        const signedTransaction =StellarSdk.TransactionBuilder.fromXdr(signedXDR,networkPassphrase);
        const { id: submittedId, hash: txHash } = await submitWithTimeoutRecovery(horizon,signedTransaction);
        let txResult;
        const maxAttempts = 10; 
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            txResult = await soroban.getTransaction(txHash);
            if (txResult.status !== 'NOT_FOUND') break;
            await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        if (!txResult || txResult.status === 'NOT_FOUND') {
            throw new Error(
                `STATUS_UNKNOWN: Transaction status unknown after polling — check txHash manually: ${submittedId}`
            );
        }
        if (txResult.status !== 'SUCCESS') {
            throw new Error(`Transaction failed on-chain with status: ${txResult.status}`);
        }

        const returnValue = txResult.returnValue;
        let received = null;
        if (returnValue != null) {
            const receivedRaw = StellarSdk.scValToNative(returnValue);
            received = Number(receivedRaw) / 1e7;
        }

        return {
            status: true,
            txHash:txHash,
            fromAsset: assetIn.code,
            toAsset: assetOut.code,
            amount: amount,
            received,
            txResult,
        };
    } catch (error) {
        console.error('error in Aquarius:', error);
        return {
            status: false,
            error: error.message || String(error),
            txHash: null,
            fromAsset: assetIn?.code ?? null,
            toAsset: assetOut?.code ?? null,
            amount: null,
        };
    }
}
export { GetAquariusSwapQuote, ExecuteAquariusSwap, submitWithTimeoutRecovery };