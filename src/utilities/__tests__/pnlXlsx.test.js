import { unzipSync, strFromU8 } from 'fflate';
import { buildPnlWorkbook, prepareReport, parseMoney, fmtLongDate } from '../pnlXlsx';

// Trimmed from a real 1-week /pnl response (DeFindex vault + spot trades).
const DEFINDEX = 'CAU2JVUBXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXKEKTYF';
const AFR = 'GBX6YI45XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXRQN54W';
const AQUA = 'GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA';

const weekResponse = {
  rawCount: 9,
  collapsedCount: 9,
  skippedCount: 0,
  noPriceCount: 0,
  totalPortfolioValue: 1.274109447792285,
  totalPnL: -0.00038755220771451843,
  totalRealized: -0.0012521611134243688,
  totalUnrealized: 0.0008646089057098503,
  usdcSpent: 0.3229,
  usdcReceived: 0.0984042,
  netUSDCFlow: -0.22449579999999997,
  winRate: 50,
  activeDays: 4,
  mostTradedAsset: 'SOROBAN',
  positions: [
    { asset: 'XLM', issuer: '', remaining: 1.8360186, avgCost: 0.12140399884837767, currentPrice: 0.12163369999836351, currentValue: 0.22332173558381538, unrealized: 0.00042173558381539567, realizedPnL: 0 },
    { asset: 'AFR', issuer: AFR, remaining: 0, avgCost: 0, currentPrice: null, currentValue: null, unrealized: null, realizedPnL: -0.0023308151798201587 },
    { asset: 'SOROBAN', issuer: DEFINDEX, label: 'DeFindex USDC Vault', category: 'defi', remaining: 1.0501794000000002, avgCost: 1.0001575339285602, currentPrice: 1.0005792459921319, currentValue: 1.0507877122084697, unrealized: 0.00044287332189445465, realizedPnL: 0.0003436388865756257 },
    { asset: 'AQUA', issuer: AQUA, remaining: 0, avgCost: 0, currentPrice: null, currentValue: null, unrealized: null, realizedPnL: 0.0007350151798201643 },
  ],
  defiPositions: [
    { asset: 'SOROBAN', issuer: DEFINDEX, label: 'DeFindex USDC Vault', shares: 1.0501794000000002, currentPrice: 1.0005792459921319, currentValue: 1.0507877122084697, costBasis: 1.0503448388865753, deposited: 3.05, withdrawn: 1.9999988, pnl: 0.0007865122084700803 },
  ],
  disposals: [
    { asset: 'SOROBAN', issuer: DEFINDEX, label: 'DeFindex USDC Vault', category: 'defi', date: '2026-12-04', amount: 1.9993433, proceeds: 1.9999988, pnl: 0.0003436388865756257 },
    { asset: 'AFR', issuer: AFR, category: 'trade', date: '2026-12-08', amount: 253.71804419999998, proceeds: 0.09766918482017983, pnl: -0.0023308151798201587 },
    { asset: 'AQUA', issuer: AQUA, category: 'trade', date: '2026-12-08', amount: 489.57818399999996, proceeds: 0.0984042, pnl: 0.0007350151798201643 },
  ],
  trades: [
    { date: '2026-12-03', type: 'BUY', category: 'defi', label: 'DeFindex USDC Vault', action: 'BUY  SOROBAN', amount: '2.8195602 SOROBAN', price: '$1.000156 USDC/SOROBAN', usdc: '$2.820000', pnl: '', pnlNum: 0, source: 'exact' },
    { date: '2026-12-03', type: 'BUY', category: 'defi', label: 'DeFindex USDC Vault', action: 'BUY  SOROBAN', amount: '0.2299625 SOROBAN', price: '$1.000163 USDC/SOROBAN', usdc: '$0.230000', pnl: '', pnlNum: 0, source: 'exact' },
    { date: '2026-12-04', type: 'SELL', category: 'defi', label: 'DeFindex USDC Vault', action: 'SELL SOROBAN', amount: '1.9993433 SOROBAN', price: '$1.000328 USDC/SOROBAN', usdc: '$1.999999', pnl: '+$0.000344', pnlNum: 0.0003436388865756257, source: 'exact' },
    { date: '2026-12-07', type: 'BUY', action: 'BUY  XLM', amount: '0.8360186 XLM', price: '$0.119615 USDC/XLM', usdc: '$0.100000', pnl: '', pnlNum: 0, source: 'exact' },
    { date: '2026-12-08', type: 'BUY', action: 'BUY  AFR', amount: '253.7180442 AFR', price: '$0.000394 USDC/AFR', usdc: '$0.100000', pnl: '', pnlNum: 0, source: 'exact' },
    { date: '2026-12-08', type: 'SWAP', action: 'SWAP', amount: '253.7180 AFR → 489.5782 AQUA', price: '$0.000385 USDC/AFR', usdc: '~$0.097669', pnl: '$-0.002331', pnlNum: -0.0023308151798201587, source: 'XLM-hop (stale): AFR/XLM $62.18 @ 12-08 06:01:33 × XLM/USDC $358.54 @ 12-08 07:05:13' },
    { date: '2026-12-08', type: 'SELL', action: 'SELL AQUA', amount: '489.5781840 AQUA', price: '$0.000201 USDC/AQUA', usdc: '$0.098404', pnl: '+$0.000735', pnlNum: 0.0007350151798201643, source: 'exact' },
    { date: '2026-12-08', type: 'BUY', action: 'BUY  XLM', amount: '0.0100000 XLM', price: '$0.122900 USDC/XLM', usdc: '$0.001229', pnl: '', pnlNum: 0, source: 'exact' },
    { date: '2026-12-08', type: 'BUY', action: 'BUY  XLM', amount: '0.9900000 XLM', price: '$0.122900 USDC/XLM', usdc: '$0.121671', pnl: '', pnlNum: 0, source: 'exact' },
  ],
};

const unpack = (bytes) => {
  const files = unzipSync(bytes);
  const text = (name) => (files[name] ? strFromU8(files[name]) : null);
  const strings = [...text('xl/sharedStrings.xml').matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1]);
  return { files, text, strings };
};

describe('parseMoney', () => {
  it('reads engine money strings', () => {
    expect(parseMoney('$-0.000580')).toBeCloseTo(-0.00058, 9);
    expect(parseMoney('+$0.009883')).toBeCloseTo(0.009883, 9);
    expect(parseMoney('~$0.163234')).toBeCloseTo(0.163234, 9);
    expect(parseMoney('-$1,234.5')).toBe(-1234.5);
    expect(parseMoney('$66199.634000 USDC/BTC')).toBeCloseTo(66199.634, 6);
    expect(parseMoney('253.7180 AFR → 489.5782 AQUA')).toBeCloseTo(253.718, 6);
    expect(parseMoney(0.5)).toBe(0.5);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney(null)).toBeNull();
  });
});

describe('prepareReport', () => {
  const rep = prepareReport(weekResponse);

  it('uses the same headline figures as the PnL screen', () => {
    expect(rep.hero.value).toBeCloseTo(1.274109, 6);
    expect(rep.hero.totalPnL).toBeCloseTo(-0.000388, 6);
    expect(rep.hero.realized).toBeCloseTo(-0.001252, 6);
    expect(rep.hero.unrealized).toBeCloseTo(0.000865, 6);
  });

  it('orders positions by value and labels them', () => {
    expect(rep.positions.map((p) => `${p.asset} (${p.label})`)).toEqual([
      'SOROBAN (DeFindex USDC Vault)', 'XLM (XLM)', 'AFR (AFR)', 'AQUA (AQUA)',
    ]);
    expect(rep.positions[2]).toMatchObject({ currentPrice: null, currentValue: 0, unrealized: 0 });
  });

  it('lists sells and P&L swaps as disposals with full-precision amounts', () => {
    expect(rep.disposals.map((x) => [x.date, x.asset])).toEqual([
      ['2026-12-04', 'SOROBAN'], ['2026-12-08', 'AFR'], ['2026-12-08', 'AQUA'],
    ]);
    expect(rep.disposals[1].amount).toBeCloseTo(253.71804419999998, 12);
    expect(rep.disposals[1].proceeds).toBeCloseTo(0.09766918482017983, 12);
  });

  it('builds trade log rows like the report', () => {
    expect(rep.trades.map((t) => [t.category, t.action])).toEqual([
      ['DeFi', 'BUY SOROBAN (DeFindex USDC Vault)'],
      ['DeFi', 'BUY SOROBAN (DeFindex USDC Vault)'],
      ['DeFi', 'SELL SOROBAN (DeFindex USDC Vault)'],
      ['Spot', 'BUY XLM'],
      ['Spot', 'BUY AFR'],
      ['Spot', 'SWAP (AFR)'],
      ['Spot', 'SELL AQUA'],
      ['Spot', 'BUY XLM'],
      ['Spot', 'BUY XLM'],
    ]);
    expect(rep.trades[5]).toMatchObject({ price: 0.000385, value: 0.097669 });
    expect(rep.trades[0].pnl).toBeNull();
  });

  it('computes the activity overview', () => {
    expect(rep.stats).toEqual({
      totalTrades: 9, disposals: 3, winRate: 0.5, activeDays: 4,
      mostTraded: 'SOROBAN', rawLegs: 9, filtered: 0,
    });
  });

  it('copes with an empty response', () => {
    const empty = prepareReport(null);
    expect(empty.positions).toEqual([]);
    expect(empty.stats.winRate).toBeNull();
  });
});

describe('buildPnlWorkbook', () => {
  const bytes = buildPnlWorkbook(weekResponse, {
    address: 'GAOMPCKY3DYZSIAQORUFRK25TJL4KGZFGHNLFE7UQR6NHDDNWS6XS3FL',
    period: 'Last 1 Week',
    generatedAt: new Date(2026, 11, 9),
  });
  const { text, strings } = unpack(bytes);

  it('has the five report sheets and the chart', () => {
    const wb = text('xl/workbook.xml');
    expect([...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]))
      .toEqual(['Summary', 'Cost Basis', 'Disposals', 'Trade Log', 'DeFi Vaults']);
    expect(text('xl/charts/chart1.xml')).toContain('Summary!$F$23:$F$26');
    expect(text('xl/worksheets/sheet1.xml')).toContain('<drawing r:id="rId1"/>');
  });

  it('writes the header and section titles', () => {
    expect(strings).toEqual(expect.arrayContaining([
      'SwiftEx  |  Stellar Portfolio &amp; P&amp;L Report',
      'Wallet: GAOMPCKY3DYZSIAQORUFRK25TJL4KGZFGHNLFE7UQR6NHDDNWS6XS3FL   |   Period: Last 1 Week   |   Generated: Dec 9, 2026',
      'Activity Overview', 'Open Positions Breakdown', 'DeFi Vaults Breakdown', 'How to Read This Report',
      'SOROBAN (DeFindex USDC Vault)', 'CAU2JVUB...KEKTYF', 'Native XLM',
    ]));
  });

  it('links totals across sheets at the right rows', () => {
    const summary = text('xl/worksheets/sheet1.xml');
    expect(summary).toContain("<f>'DeFi Vaults'!H4</f>");
    expect(summary).toContain('<f>Disposals!H8</f>');
    expect(summary).toContain("<f>'Cost Basis'!G9</f>");
    expect(summary).toContain('<f>SUM(E23:E26)</f>');
    expect(text('xl/worksheets/sheet3.xml')).toContain("<f>IFERROR(VLOOKUP(B5,'Cost Basis'!$A:$E,5,FALSE),0)</f>");
    expect(text('xl/worksheets/sheet4.xml')).toContain('<f>SUM(G3:G11)</f>');
  });

  it('formats tiny P&L with 6 decimals', () => {
    expect(text('xl/styles.xml')).toContain('formatCode="&quot;$&quot;#,##0.000000"');
  });

  it('still builds a valid workbook with no data', () => {
    const empty = unpack(buildPnlWorkbook({}, { period: 'Last 1 Week' }));
    expect(empty.files['xl/charts/chart1.xml']).toBeUndefined();
    expect(empty.strings).toContain('No disposal events in this period.');
  });
});

describe('fmtLongDate', () => {
  it('formats like "Dec 9, 2026"', () => {
    expect(fmtLongDate(new Date(2026, 11, 9))).toBe('Dec 9, 2026');
  });
});
