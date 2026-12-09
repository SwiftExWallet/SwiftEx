// Pure swap routing rules, moved from AMMSwap.js so they can be unit tested.
import * as StellarSdk from '@stellar/stellar-sdk/axios';

export const isContractId = (value) => typeof value === 'string' && value.length === 56 && value.startsWith('C');

export const toSoroswapSlippageBps = (slippage) => {
  const bps = Math.round(parseFloat(slippage) * 100);
  return Number.isInteger(bps) && bps >= 1 && bps <= 500 ? bps : undefined;
};

export const getSoroswapContract = (token, passphrase) => {
  if (!token) return null;
  if (isContractId(token.contract)) return token.contract;

  try {
    const asset =
      token.code === 'XLM' && !token.issuer
        ? StellarSdk.Asset.native()
        : new StellarSdk.Asset(token.code, token.issuer);
    return asset.contractId(passphrase);
  } catch (error) {
    console.warn('Soroswap contract id unavailable for', token?.code, error?.message);
    return null;
  }
};

// `quote` is the backend quote already unwrapped from `{ res: ... }`.
export const normalizeSoroswapQuote = (quote, fromToken, toToken, amount, network) => {
    if (
      !quote ||
      !['INDICATIVE', 'SDK'].includes(quote.quoteType) ||
      String(quote.network).toUpperCase() !== network ||
      !quote.estimatedAmountOutFormatted
    ) {
      return null;
    }

    const sourceAmount = String(
      quote.amountInFormatted ?? amount
    );

    const destinationAmount = String(
      quote.estimatedAmountOutFormatted
    );

    const minimumReceived = String(
      quote.minimumAmountOutFormatted
    );

    const source = Number(sourceAmount);
    const destination = Number(destinationAmount);

    if (
      !Number.isFinite(source) ||
      !Number.isFinite(destination) ||
      source <= 0 ||
      destination <= 0
    ) {
      return null;
    }

    const rate = destination / source;

    return {
      status: true,
      provider: 'Soroswap',
      network: `Soroswap`,

      // Keep the full backend quote.
      rawQuote: quote,

      source: {
        code: fromToken.code,
        issuer: fromToken.issuer,
        contract: fromToken.contract,
        amount: sourceAmount,
      },

      destination: {
        code: toToken.code,
        issuer: toToken.issuer,
        contract: toToken.contract,
        amount: destinationAmount,
      },

      exchangeRate: {
        rate:
          `1 ${fromToken.code} = ` +
          `${rate.toFixed(7)} ${toToken.code}`,

        inverse:
          `1 ${toToken.code} = ` +
          `${(1 / rate).toFixed(7)} ${fromToken.code}`,
      },

      swapDetails: {
        // Slippage the backend applied (user's choice, or its 1% default).
        slippageTolerance:
          `${quote.slippageBps / 100}%`,

        minReceived: minimumReceived,

        assumedFeeBps: quote.assumedFeeBps,

        priceImpactPct: quote.priceImpactPct ?? null,
      },
    };
};

// Soroswap wins outright; otherwise Aquarius only if strictly better than SDEX.
export const pickBestRoute = ({ soroswap, aquarius, sdex }) => {
      if (soroswap?.status === true) {
        return { provider: 'Soroswap', res: soroswap };
      }

      const sdexAmount =
        sdex?.status === true
          ? parseFloat(sdex?.destination?.amount)
          : null;

      const aquariusAmount =
        aquarius?.status === true
          ? parseFloat(
            aquarius?.destination?.amount
          )
          : null;

      if (
        aquariusAmount !== null &&
        (
          sdexAmount === null ||
          aquariusAmount > sdexAmount
        )
      ) {
        return { provider: 'Aquarius', res: aquarius };
      }

      if (sdexAmount !== null) {
        return { provider: 'SDEX', res: sdex };
      }

      return null;
};

export const isSameToken = (a, b) => a?.code === b?.code;
