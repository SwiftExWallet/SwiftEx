// Pure CCTP bridge rules, moved from BridgeScreen.js so they can be unit tested.
import {CHAINS} from '../../../../../utilities/TokenUtils';
import {STELLAR_USDC_ISSUER} from '../../../../constants';

export const WALLET_ACTIVATION_FEE_USDC = '0.91';

export const createActivationRequiredQuote = ({
  amount,
  direction,
  sourceChain,
  effectiveFast,
}) => ({
  amount,
  protocolFee: '0',
  maxFee: '0',
  minimumReceived: amount,
  sourceChain,
  fast: effectiveFast,
  direction,
  requiresWalletActivation: true,
  walletActivationFee: WALLET_ACTIVATION_FEE_USDC,
});

// 404 = account not activated (false); other non-2xx = unknown (null).
export function parseStellarUsdcReady(status, data) {
  if (status === 404) {
    return false;
  }
  if (status < 200 || status > 299) {
    return null;
  }

  const balances = Array.isArray(data?.balances) ? data.balances : [];
  const configuredIssuer = CHAINS.STR?.bridgeSupportTokens?.find(
    token => token.symbol === 'USDC',
  )?.address;
  const acceptedIssuers = new Set(
    [configuredIssuer, STELLAR_USDC_ISSUER]
      .filter(Boolean)
      .map(issuer => issuer.toLowerCase()),
  );
  return balances.some(
    balance =>
      balance.asset_code === 'USDC' &&
      acceptedIssuers.has(balance.asset_issuer?.toLowerCase()),
  );
}

export function toNumber(value) {
  const next = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(next) ? next : 0;
}

export function formatBalance(value) {
  const next = toNumber(value);
  if (next === 0) return '0';
  if (next < 0.000001) return '<0.000001';
  return next.toFixed(6).replace(/\.?0+$/, '');
}

export function findPortfolioUsdcBalance(portfolio, chainKey, chainMeta) {
  if (!Array.isArray(portfolio) || !chainKey) return null;

  const usdcAsset = chainMeta?.bridgeSupportTokens?.find(
    token => token?.symbol === 'USDC',
  );
  const usdcAddress = usdcAsset?.address?.toLowerCase();
  if (!usdcAddress) return null;

  return (
    portfolio.find(
      token => token?.contractAddress?.toLowerCase?.() === usdcAddress,
    ) || null
  );
}

export function findEvmUsdcBalance(portfolio, chainKey, chainMeta) {
  if (!Array.isArray(portfolio)) return null;

  const chainLabels = new Set(
    [chainKey, chainMeta?.symbol, chainMeta?.name, chainMeta?.chainName]
      .filter(Boolean)
      .map(value => String(value).toLowerCase()),
  );

  return (
    portfolio.find(
      token =>
        token?.symbol === 'USDC' &&
        chainLabels.has(String(token?.chain || '').toLowerCase()),
    ) || null
  );
}

export function findStellarUsdcBalance(assetData, portfolio) {
  const usdcAddresses = new Set(
    [
      CHAINS.STR?.bridgeSupportTokens?.find(token => token?.symbol === 'USDC')
        ?.address,
      STELLAR_USDC_ISSUER,
    ]
      .filter(Boolean)
      .map(address => address.toLowerCase()),
  );
  const assetBalance = Array.isArray(assetData)
    ? assetData.find(
        asset =>
          usdcAddresses.has(asset?.asset_issuer?.toLowerCase?.()) ||
          usdcAddresses.has(asset?.contractAddress?.toLowerCase?.()) ||
          (asset?.symbol === 'USDC' &&
            Boolean(asset?.asset_issuer || asset?.contractAddress)),
      )
    : null;
  if (assetBalance) return assetBalance;

  return (
    findPortfolioUsdcBalance(portfolio, 'STR', CHAINS.STR) ||
    portfolio?.find?.(
      token => token?.symbol === 'USDC' && Boolean(token?.contractAddress),
    ) ||
    null
  );
}

export function getStepIndex(status) {
  if (!status) return -1;
  if (
    [
      'APPROVAL_SIGNATURE_REQUIRED',
      'APPROVAL_PENDING',
      'BRIDGE_SIGNATURE_REQUIRED',
      'BURN_SIGNATURE_REQUIRED',
      'STELLAR_APPROVAL_SIGNATURE_REQUIRED',
      'STELLAR_APPROVAL_PENDING',
      'SOURCE_PENDING',
      'STELLAR_SIGNATURE_REQUIRED',
    ].includes(status)
  )
    return 0;
  if (status === 'ATTESTATION_PENDING') return 1;
  if (['MINT_SIGNATURE_REQUIRED', 'DESTINATION_PENDING'].includes(status))
    return 2;
  if (status === 'COMPLETED') return 3;
  return -1;
}

export function requiredSourceUsdc({quote, amount, shouldShowActivationFee}) {
  return quote
    ? toNumber(quote.amount || amount) +
        (quote.requiresWalletActivation || shouldShowActivationFee
          ? toNumber(quote.walletActivationFee || WALLET_ACTIVATION_FEE_USDC)
          : 0)
    : toNumber(amount);
}

export function hasInsufficientSourceBalance({quote, required, balance}) {
  return !!quote && required > 0 && balance < required;
}

export function isActivationRequiredError(value) {
  const raw = value?.message || String(value || '');
  return /trustline|wallet.*activated|wallet.*activation|does not have USDC/i.test(
    raw,
  );
}

export function readableError(value) {
  const raw = value?.message || String(value || 'Request failed');
  if (
    /trustline|wallet.*activated|wallet.*activation|does not have USDC/i.test(
      raw,
    )
  )
    return 'Stellar wallet needs activation and USDC trustline setup before receiving CCTP USDC.';
  if (/not enough allowance|allowance to spend|allowance/i.test(raw))
    return 'Stellar USDC approval required. Approve the Token Messenger to spend this USDC amount, then start the bridge again.';
  if (/estimateGas|execution reverted|missing revert data/i.test(raw))
    return 'Bridge router rejected this transaction. Check the selected chain, USDC balance, approval, and try a fresh quote.';
  if (/network|fetch failed|timeout/i.test(raw))
    return 'Network request failed. Check your connection and try again.';
  return raw;
}
