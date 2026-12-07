const StellarSdk = require('@stellar/stellar-sdk/axios');
const {
  getSoroswapContract,
  isContractId,
  isSameToken,
  normalizeSoroswapQuote,
  pickBestRoute,
  toSoroswapSlippageBps,
} = require('../swapRouting');

const XLM = {code: 'XLM'};
const USDC = {
  code: 'USDC',
  issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  contract: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
};

const quote = overrides => ({
  quoteType: 'INDICATIVE',
  network: 'testnet',
  amountInFormatted: '10',
  estimatedAmountOutFormatted: '1',
  minimumAmountOutFormatted: '0.99',
  slippageBps: 100,
  assumedFeeBps: 30,
  ...overrides,
});

const route = amount => ({status: true, destination: {amount}});
const failed = {status: false, destination: {amount: '999'}};

describe('Swap routing: toSoroswapSlippageBps', () => {
  test('FAIL: 0% -> undefined', () => {
    expect(toSoroswapSlippageBps('0')).toBeUndefined();
  });

  test('FAIL: 6% = 600 bps -> undefined', () => {
    expect(toSoroswapSlippageBps('6')).toBeUndefined();
  });

  test('FAIL: "abc" -> undefined', () => {
    expect(toSoroswapSlippageBps('abc')).toBeUndefined();
  });

  test('OK: 0.5% -> 50', () => {
    expect(toSoroswapSlippageBps('0.5%')).toBe(50);
  });
});

describe('Swap routing: normalizeSoroswapQuote', () => {
  test('FAIL: quoteType "FIRM" -> null', () => {
    expect(
      normalizeSoroswapQuote(quote({quoteType: 'FIRM'}), XLM, USDC, '10', 'TESTNET'),
    ).toBeNull();
  });

  test('FAIL: network mismatch -> null', () => {
    expect(normalizeSoroswapQuote(quote(), XLM, USDC, '10', 'MAINNET')).toBeNull();
  });

  test('FAIL: no estimatedAmountOutFormatted -> null', () => {
    expect(
      normalizeSoroswapQuote(
        quote({estimatedAmountOutFormatted: undefined}),
        XLM,
        USDC,
        '10',
        'TESTNET',
      ),
    ).toBeNull();
  });

  test('FAIL: zero output -> null', () => {
    expect(
      normalizeSoroswapQuote(
        quote({estimatedAmountOutFormatted: '0'}),
        XLM,
        USDC,
        '10',
        'TESTNET',
      ),
    ).toBeNull();
  });

  test('OK: valid quote -> provider Soroswap, rate "1 XLM = 0.1000000 USDC"', () => {
    const q = quote();
    expect(normalizeSoroswapQuote(q, XLM, USDC, '10', 'TESTNET')).toEqual({
      status: true,
      provider: 'Soroswap',
      network: 'Soroswap',
      rawQuote: q,
      source: {code: 'XLM', issuer: undefined, contract: undefined, amount: '10'},
      destination: {
        code: 'USDC',
        issuer: USDC.issuer,
        contract: USDC.contract,
        amount: '1',
      },
      exchangeRate: {
        rate: '1 XLM = 0.1000000 USDC',
        inverse: '1 USDC = 10.0000000 XLM',
      },
      swapDetails: {
        slippageTolerance: '1%',
        minReceived: '0.99',
        assumedFeeBps: 30,
        priceImpactPct: null,
      },
    });
  });

  test('OK: missing minimum -> minReceived is "undefined", known quirk unchanged', () => {
    const res = normalizeSoroswapQuote(
      quote({minimumAmountOutFormatted: undefined}),
      XLM,
      USDC,
      '10',
      'TESTNET',
    );
    expect(res.swapDetails.minReceived).toBe('undefined');
  });
});

describe('Swap routing: pickBestRoute', () => {
  test('OK: Soroswap ok -> Soroswap even if others better', () => {
    const soroswap = route('1');
    expect(
      pickBestRoute({soroswap, aquarius: route('5'), sdex: route('4')}),
    ).toEqual({provider: 'Soroswap', res: soroswap});
  });

  test('OK: Aquarius > SDEX -> Aquarius', () => {
    const aquarius = route('5');
    expect(
      pickBestRoute({soroswap: null, aquarius, sdex: route('4')}),
    ).toEqual({provider: 'Aquarius', res: aquarius});
  });

  test('OK: SDEX > Aquarius -> SDEX', () => {
    const sdex = route('5');
    expect(pickBestRoute({aquarius: route('4'), sdex})).toEqual({
      provider: 'SDEX',
      res: sdex,
    });
  });

  test('OK: equal amounts -> SDEX', () => {
    const sdex = route('5');
    expect(pickBestRoute({aquarius: route('5.0'), sdex})).toEqual({
      provider: 'SDEX',
      res: sdex,
    });
  });

  test('OK: Aquarius failed -> SDEX', () => {
    const sdex = route('1');
    expect(pickBestRoute({aquarius: failed, sdex})).toEqual({
      provider: 'SDEX',
      res: sdex,
    });
  });

  test('FAIL: all providers failed -> null', () => {
    expect(
      pickBestRoute({soroswap: failed, aquarius: null, sdex: failed}),
    ).toBeNull();
  });
});

describe('Swap routing: isSameToken', () => {
  test('FAIL: same token picked on both sides -> rejected', () => {
    expect(isSameToken(USDC, {...USDC, name: 'USD Coin'})).toBe(true);
    expect(isSameToken(USDC, XLM)).toBe(false);
  });
});

describe('Swap routing: getSoroswapContract', () => {
  test('OK: contract token -> its C... id', () => {
    expect(isContractId(USDC.contract)).toBe(true);
    expect(getSoroswapContract(USDC, StellarSdk.Networks.TESTNET)).toBe(
      USDC.contract,
    );
  });

  test('OK: XLM -> native contract id for passphrase', () => {
    expect(getSoroswapContract(XLM, StellarSdk.Networks.TESTNET)).toBe(
      'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    );
    expect(getSoroswapContract(XLM, StellarSdk.Networks.PUBLIC)).toBe(
      'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
    );
  });

  test('FAIL: bad issuer -> null', () => {
    expect(
      getSoroswapContract({code: 'USDC', issuer: 'GBAD'}, StellarSdk.Networks.TESTNET),
    ).toBeNull();
  });
});
