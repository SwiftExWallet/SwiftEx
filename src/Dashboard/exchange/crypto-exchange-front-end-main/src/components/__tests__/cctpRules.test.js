jest.mock('../../../../../constants', () => ({
  STELLAR_USDC_ISSUER: 'GCONSTISSUER',
  STELLAR_URL: {URL: 'https://horizon.example'},
  ENVIRONMENT: undefined,
}));
jest.mock('../../../../../../utilities/TokenUtils', () => ({
  CHAINS: {
    STR: {bridgeSupportTokens: [{symbol: 'USDC', address: 'GUSDCISSUER'}]},
  },
}));

const {
  WALLET_ACTIVATION_FEE_USDC,
  createActivationRequiredQuote,
  findEvmUsdcBalance,
  findPortfolioUsdcBalance,
  findStellarUsdcBalance,
  getStepIndex,
  hasInsufficientSourceBalance,
  isActivationRequiredError,
  parseStellarUsdcReady,
  readableError,
  requiredSourceUsdc,
  toNumber,
} = require('../cctpRules');

describe('CCTP onboarding: readableError', () => {
  test('FAIL: missing trustline -> asks to activate wallet', () => {
    expect(
      readableError(new Error('Account has no trustline for USDC')),
    ).toContain('needs activation and USDC trustline');
  });

  test('FAIL: missing allowance -> asks for USDC approval', () => {
    expect(readableError(new Error('not enough allowance'))).toContain(
      'Stellar USDC approval required',
    );
  });

  test('FAIL: estimateGas revert -> router rejected message', () => {
    expect(
      readableError(new Error('estimateGas: execution reverted')),
    ).toContain('Bridge router rejected this transaction');
  });

  test('FAIL: network timeout -> connection message', () => {
    expect(readableError(new Error('timeout of 10000ms exceeded'))).toBe(
      'Network request failed. Check your connection and try again.',
    );
  });

  test('FAIL: unknown error -> raw message passed through', () => {
    expect(readableError(new Error('Quote expired'))).toBe('Quote expired');
  });

  test('FAIL: non-Error input, string or undefined -> returns a string', () => {
    expect(readableError('plain failure')).toBe('plain failure');
    expect(readableError(undefined)).toBe('Request failed');
    expect(readableError(null)).toBe('Request failed');
    expect(isActivationRequiredError(undefined)).toBe(false);
  });
});

describe('CCTP onboarding: isActivationRequiredError', () => {
  test('FAIL: "does not have USDC" -> true', () => {
    expect(
      isActivationRequiredError(new Error('Destination does not have USDC')),
    ).toBe(true);
  });

  test('OK: unrelated error -> false', () => {
    expect(isActivationRequiredError(new Error('Quote expired'))).toBe(false);
  });
});

describe('CCTP onboarding: source balance', () => {
  test('FAIL: balance below amount plus 0.91 fee -> insufficient', () => {
    const quote = {amount: '10', requiresWalletActivation: true};
    const required = requiredSourceUsdc({
      quote,
      amount: '10',
      shouldShowActivationFee: false,
    });
    expect(required).toBeCloseTo(10.91);
    expect(hasInsufficientSourceBalance({quote, required, balance: 10.5})).toBe(
      true,
    );
  });

  test('FAIL: comma balance "1,000" below 1000.5 -> insufficient', () => {
    const quote = {amount: '1000.5'};
    const required = requiredSourceUsdc({
      quote,
      amount: '1000.5',
      shouldShowActivationFee: false,
    });
    const balance = findEvmUsdcBalance(
      [{symbol: 'USDC', chain: 'ETH', balance: '1,000'}],
      'ETH',
      {},
    ).balance;
    // the screen converts the token balance with toNumber before comparing
    expect(toNumber(balance)).toBe(1000);
    expect(
      hasInsufficientSourceBalance({
        quote,
        required,
        balance: toNumber(balance),
      }),
    ).toBe(true);
  });

  test('OK: balance exactly equal -> sufficient', () => {
    const quote = {amount: '25'};
    const required = requiredSourceUsdc({
      quote,
      amount: '25',
      shouldShowActivationFee: false,
    });
    expect(hasInsufficientSourceBalance({quote, required, balance: 25})).toBe(
      false,
    );
  });

  test('OK: no quote -> never insufficient', () => {
    const required = requiredSourceUsdc({
      quote: null,
      amount: '50',
      shouldShowActivationFee: true,
    });
    expect(required).toBe(50);
    expect(
      hasInsufficientSourceBalance({quote: null, required, balance: 0}),
    ).toBe(false);
  });

  test('OK: required = amount when wallet ready', () => {
    expect(
      requiredSourceUsdc({
        quote: {amount: '12'},
        amount: '12',
        shouldShowActivationFee: false,
      }),
    ).toBe(12);
  });

  test('OK: required = amount plus 0.91 when activation needed', () => {
    expect(
      requiredSourceUsdc({
        quote: {amount: '12'},
        amount: '12',
        shouldShowActivationFee: true,
      }),
    ).toBeCloseTo(12.91);
  });
});

describe('CCTP onboarding: parseStellarUsdcReady', () => {
  test('FAIL: 404 account -> false, not activated', () => {
    expect(parseStellarUsdcReady(404, null)).toBe(false);
  });

  test('FAIL: 500 -> null, unknown', () => {
    expect(parseStellarUsdcReady(500, null)).toBe(null);
  });

  test('FAIL: USDC from wrong issuer -> false', () => {
    expect(
      parseStellarUsdcReady(200, {
        balances: [{asset_code: 'USDC', asset_issuer: 'GFAKEISSUER'}],
      }),
    ).toBe(false);
  });

  test('OK: USDC from accepted issuer, any case -> true', () => {
    expect(
      parseStellarUsdcReady(200, {
        balances: [{asset_code: 'USDC', asset_issuer: 'gusdcissuer'}],
      }),
    ).toBe(true);
    expect(
      parseStellarUsdcReady(200, {
        balances: [{asset_code: 'USDC', asset_issuer: 'GConstIssuer'}],
      }),
    ).toBe(true);
  });
});

describe('CCTP onboarding: getStepIndex', () => {
  test('FAIL: unknown status -> -1', () => {
    expect(getStepIndex('SOMETHING_ELSE')).toBe(-1);
    expect(getStepIndex(undefined)).toBe(-1);
  });

  test('OK: SOURCE_PENDING -> 0', () => {
    expect(getStepIndex('SOURCE_PENDING')).toBe(0);
  });

  test('OK: ATTESTATION_PENDING -> 1', () => {
    expect(getStepIndex('ATTESTATION_PENDING')).toBe(1);
  });

  test('OK: DESTINATION_PENDING -> 2', () => {
    expect(getStepIndex('DESTINATION_PENDING')).toBe(2);
  });

  test('OK: COMPLETED -> 3', () => {
    expect(getStepIndex('COMPLETED')).toBe(3);
  });
});

describe('CCTP onboarding: find USDC balance', () => {
  test('OK: EVM USDC matched by chain label', () => {
    const portfolio = [
      {symbol: 'USDC', chain: 'BSC', balance: '1'},
      {symbol: 'USDC', chain: 'arbitrum', balance: '2'},
    ];
    expect(
      findEvmUsdcBalance(portfolio, 'ARB', {name: 'Arbitrum'}).balance,
    ).toBe('2');
  });

  test('OK: Stellar USDC matched by issuer', () => {
    const assetData = [
      {asset_code: 'XLM', asset_issuer: 'GOTHER'},
      {asset_code: 'USDC', asset_issuer: 'gusdcissuer', balance: '7'},
    ];
    expect(findStellarUsdcBalance(assetData, []).balance).toBe('7');
  });

  test('OK: portfolio USDC matched by contract address', () => {
    const portfolio = [
      {symbol: 'USDT', contractAddress: '0xbbb', balance: '1'},
      {symbol: 'USDC', contractAddress: '0xAAA', balance: '3'},
    ];
    const chainMeta = {
      bridgeSupportTokens: [{symbol: 'USDC', address: '0xaaa'}],
    };
    expect(findPortfolioUsdcBalance(portfolio, 'ETH', chainMeta).balance).toBe(
      '3',
    );
  });
});

describe('CCTP onboarding: activation quote', () => {
  test('OK: activation-required quote has fee 0.91 and requiresWalletActivation', () => {
    const quote = createActivationRequiredQuote({
      amount: '5',
      direction: 'EVM_TO_STELLAR',
      sourceChain: 'sepolia',
      effectiveFast: false,
    });
    expect(WALLET_ACTIVATION_FEE_USDC).toBe('0.91');
    expect(quote.walletActivationFee).toBe('0.91');
    expect(quote.requiresWalletActivation).toBe(true);
    expect(quote.minimumReceived).toBe('5');
  });
});
