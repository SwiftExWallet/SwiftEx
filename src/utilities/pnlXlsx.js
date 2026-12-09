// Builds the Stellar P&L workbook (.xlsx bytes) from a /pnl engine response.
//
// Layout follows the "SwiftEx | Stellar Portfolio & P&L Report" design:
//   Summary      KPIs, cost-basis adjusted P&L, activity, open positions (+ chart),
//                DeFi vaults, how-to notes
//   Cost Basis   opening balances (yellow cells are editable)
//   Disposals    every sell / P&L swap, cost basis pulled from Cost Basis by VLOOKUP
//   Trade Log    every trade leg in date order
//   DeFi Vaults  vault positions
//
// Pure: no React Native imports, so it can be unit tested. Headline figures
// come from buildPnlModel() so the sheet shows the same numbers as the PnL screen.
import { zipSync, strToU8 } from 'fflate';
import { buildPnlModel, assetKey, isNum } from '../Dashboard/reusables/pnlModel';

// ─── Palette / number formats ────────────────────────────────────────────────
const C = {
  navy: '0F172A', slate: '64748B', ink: '1E293B', white: 'FFFFFF',
  zebra: 'F8FAFC', head: 'F1F5F9', line: 'E2E8F0', line2: 'CBD5E1',
  green: '059669', greenBg: 'ECFDF5', red: 'DC2626', redBg: 'FEF2F2',
  blue: '1D4ED8', blueBg: 'EFF6FF',
  noteText: '92400E', noteBg: 'FFFBEB', noteLine: 'FDE68A', edit: 'F59E0B',
};

const NF = {
  gen: 'General',
  usd2: '"$"#,##0.00',
  usd4: '"$"#,##0.0000',
  usd6: '"$"#,##0.000000',
  qty: '#,##0.0000',
  int: '#,##0',
  pct: '0.00%',
};
const BUILTIN_NF = { General: 0, '#,##0': 3, '0.00%': 10 };

// ─── Small helpers ───────────────────────────────────────────────────────────
const num = (v) => (isNum(v) ? Number(v) : null);

// Tiny non-zero money keeps 6 decimals so it doesn't read as $0.00.
const isTiny = (v) => v !== null && v !== 0 && Math.abs(v) < 0.01;
const usdFmt = (v) => (isTiny(v) ? NF.usd6 : NF.usd2);
const signColor = (v) => (!v ? null : v > 0 ? C.green : C.red);

// "$-0.000580", "+$0.009883", "~$0.163234", "$0.15 USDC/XLM", "253.7180 AFR → …"
export const parseMoney = (v) => {
  if (isNum(v)) return Number(v);
  const s = String(v ?? '').replace(/,/g, '');
  const m = s.match(/\d+(?:\.\d+)?(?:e-?\d+)?/i);
  if (!m) return null;
  const neg = s.slice(0, m.index).includes('-');
  return neg ? -Number(m[0]) : Number(m[0]);
};

const dateOnly = (v) => String(v ?? '').slice(0, 10);

const tradeAsset = (t) => {
  if (t?.asset) return String(t.asset);
  const m = String(t?.amount ?? '').match(/^\s*[\d.,]+\s+(\S+)/);
  return m ? m[1] : '';
};

const shortIssuer = (issuer) => {
  const s = String(issuer || '');
  if (!s || s === 'native') return 'Native XLM';
  return s.length > 16 ? `${s.slice(0, 8)}...${s.slice(-6)}` : s;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtLongDate = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

const xe = (v) =>
  String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const colLetter = (n) => {
  let s = '';
  while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const ref = (r, c) => `${colLetter(c)}${r}`;
const sumOf = (list, f) => list.reduce((s, x) => s + (f(x) ?? 0), 0);

// ─── Styles (deduplicated registry → styles.xml) ─────────────────────────────
function makeStyles() {
  const fonts = [];
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const numFmts = [];
  const xfs = [];
  const cache = new Map();
  const indexOf = (list, xml) => {
    let i = list.indexOf(xml);
    if (i < 0) { list.push(xml); i = list.length - 1; }
    return i;
  };
  const side = (name, s) =>
    s ? `<${name} style="${s[0]}"><color rgb="FF${s[1]}"/></${name}>` : `<${name}/>`;

  const get = (spec = {}) => {
    const key = JSON.stringify(spec);
    if (cache.has(key)) return cache.get(key);
    const { b, sz = 10, color = C.ink, fill, border = {}, nf = NF.gen, h, wrap } = spec;
    const fontId = indexOf(fonts,
      `<font>${b ? '<b/>' : ''}<sz val="${sz}"/><color rgb="FF${color}"/><name val="Arial"/><family val="2"/></font>`);
    const fillId = fill
      ? indexOf(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`)
      : 0;
    const borderId = indexOf(borders,
      `<border>${side('left', border.l)}${side('right', border.r)}${side('top', border.t)}${side('bottom', border.b)}<diagonal/></border>`);
    let numFmtId = BUILTIN_NF[nf];
    if (numFmtId === undefined) numFmtId = 164 + indexOf(numFmts, nf);
    const align = `<alignment${h ? ` horizontal="${h}"` : ''} vertical="center"${wrap ? ' wrapText="1"' : ''}/>`;
    xfs.push(
      `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" ` +
      `applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`,
    );
    const id = xfs.length - 1;
    cache.set(key, id);
    return id;
  };
  get({}); // xf 0 = default (Arial 10)

  const xml = () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xe(f)}"/>`).join('')}</numFmts>
<fonts count="${fonts.length}">${fonts.join('')}</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  return { get, xml };
}

// Named looks from the reference design.
function makeLook(st) {
  const thin = (c = C.line) => ['thin', c];
  const med = (c) => ['medium', c];
  const rowBorder = { b: thin() };
  return {
    title: st.get({ b: true, sz: 15, color: C.white, fill: C.navy, h: 'left' }),
    subtitle: st.get({ sz: 9, color: C.slate, fill: C.zebra, h: 'left', border: rowBorder }),
    note: (h = 'left') => st.get({
      sz: 9, color: C.noteText, fill: C.noteBg, h, wrap: true,
      border: { l: thin(C.noteLine), r: thin(C.noteLine), t: thin(C.noteLine), b: thin(C.noteLine) },
    }),
    section: st.get({ b: true, color: C.white, fill: C.navy, h: 'left' }),
    kpiLabel: st.get({
      b: true, sz: 8, color: C.slate, fill: C.zebra, h: 'center',
      border: { l: thin(), r: thin(), t: thin() },
    }),
    kpiValue: (v, colored) => st.get({
      b: true, sz: 13, color: (colored && signColor(v)) || C.navy, fill: C.white, h: 'center',
      nf: typeof v === 'number' ? usdFmt(v) : NF.gen,
      border: { l: thin(), r: thin(), b: med(C.line2) },
    }),
    adjLabel: st.get({ b: true, color: C.navy, fill: C.zebra, h: 'left', border: rowBorder }),
    adjValue: (v) => st.get({
      b: true, color: v < 0 ? C.red : C.green, fill: v < 0 ? C.redBg : C.greenBg, h: 'right',
      nf: usdFmt(v), border: rowBorder,
    }),
    head: (h = 'left') => st.get({
      b: true, color: C.navy, fill: C.head, h, wrap: true,
      border: { t: thin(), b: med(C.line2) },
    }),
    // Body cells: zebra rows, thin bottom rule.
    name: (alt) => st.get({ b: true, color: C.navy, fill: alt ? C.zebra : C.white, h: 'left', border: rowBorder }),
    text: (alt, h = 'left') => st.get({ fill: alt ? C.zebra : C.white, h, border: rowBorder }),
    value: (alt, nf, extra = {}) => st.get({ fill: alt ? C.zebra : C.white, h: 'right', nf, border: rowBorder, ...extra }),
    // Signed money: bold green/red when non-zero, plain $0.00 when zero.
    pnl: (alt, v) => {
      const color = signColor(v);
      return st.get(color
        ? { b: true, color, fill: alt ? C.zebra : C.white, h: 'right', nf: usdFmt(v), border: rowBorder }
        : { fill: alt ? C.zebra : C.white, h: 'right', nf: NF.usd2, border: rowBorder });
    },
    formula: (nf) => st.get({ b: true, color: C.navy, fill: C.white, h: 'right', nf, border: rowBorder }),
    formulaPnl: (v) => st.get({
      b: true, color: v < 0 ? C.red : C.green, fill: v < 0 ? C.redBg : C.greenBg, h: 'right',
      nf: usdFmt(v), border: rowBorder,
    }),
    pct: (v) => st.get({
      b: true, color: v < 0 ? C.red : C.green, fill: v < 0 ? C.redBg : C.greenBg, h: 'right',
      nf: NF.pct, border: rowBorder,
    }),
    editable: (nf) => st.get({
      fill: C.noteBg, h: 'right', nf,
      border: { l: med(C.edit), r: med(C.edit), t: med(C.edit), b: med(C.edit) },
    }),
    total: (h = 'left', nf = NF.gen, color = C.navy) => st.get({
      b: true, color, fill: C.head, h, nf,
      border: { t: med(C.navy), b: med(C.navy) },
    }),
    totalMoney: (v, signed) => st.get({
      b: true, color: (signed && signColor(v)) || C.navy, fill: C.head, h: 'right',
      nf: usdFmt(v), border: { t: med(C.navy), b: med(C.navy) },
    }),
    howTo: st.get({ sz: 9, color: C.slate, fill: C.white, h: 'left', wrap: true, border: rowBorder }),
    badge: (type) => {
      if (type === 'BUY') return st.get({ b: true, color: C.green, fill: C.greenBg, h: 'center', border: rowBorder });
      if (type === 'SELL') return st.get({ b: true, color: C.red, fill: C.redBg, h: 'center', border: rowBorder });
      return st.get({ b: true, sz: 9, color: C.blue, fill: C.blueBg, h: 'center', border: rowBorder });
    },
  };
}

// ─── Shared strings + sheet builder ──────────────────────────────────────────
function makeSST() {
  const list = [];
  const map = new Map();
  const add = (v) => {
    const k = String(v ?? '');
    if (!map.has(k)) { map.set(k, list.length); list.push(k); }
    return map.get(k);
  };
  const xml = () =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${list.length}" uniqueCount="${list.length}">` +
    list.map((s) => `<si><t xml:space="preserve">${xe(s)}</t></si>`).join('') +
    `</sst>`;
  return { add, xml };
}

function makeSheet(sst) {
  const rows = new Map();
  const heights = {};
  const merges = [];
  const put = (r, c, xml) => {
    if (!rows.has(r)) rows.set(r, new Map());
    rows.get(r).set(c, xml);
  };
  const api = {
    str: (r, c, v, s) => put(r, c, `<c r="${ref(r, c)}" s="${s}" t="s"><v>${sst.add(v)}</v></c>`),
    num: (r, c, v, s) => put(r, c, isNum(v)
      ? `<c r="${ref(r, c)}" s="${s}"><v>${Number(v)}</v></c>`
      : `<c r="${ref(r, c)}" s="${s}"/>`),
    // Formula with its cached result (recalculated on open anyway).
    fx: (r, c, f, cached, s) => put(r, c, typeof cached === 'string'
      ? `<c r="${ref(r, c)}" s="${s}" t="str"><f>${xe(f)}</f><v>${xe(cached)}</v></c>`
      : `<c r="${ref(r, c)}" s="${s}"><f>${xe(f)}</f>${isNum(cached) ? `<v>${Number(cached)}</v>` : ''}</c>`),
    blank: (r, c, s) => put(r, c, `<c r="${ref(r, c)}" s="${s}"/>`),
    // Value or '—' when unknown.
    numOrDash: (r, c, v, s, dashStyle) => (isNum(v) ? api.num(r, c, v, s) : api.str(r, c, '—', dashStyle ?? s)),
    height: (r, h) => { heights[r] = h; },
    // Merged block: text in the first cell, same style across so fills/borders cover it.
    band: (r, c1, c2, v, s) => {
      api.str(r, c1, v, s);
      for (let c = c1 + 1; c <= c2; c++) api.blank(r, c, s);
      if (c2 > c1) merges.push(`${ref(r, c1)}:${ref(r, c2)}`);
    },
    xml: ({ cols, freezeRow = 0, drawing = false }) => {
      const allRows = [...new Set([...rows.keys(), ...Object.keys(heights).map(Number)])].sort((a, b) => a - b);
      const data = allRows.map((r) => {
        const cells = rows.get(r);
        const body = cells ? [...cells.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => x).join('') : '';
        const ht = heights[r] ? ` ht="${heights[r]}" customHeight="1"` : '';
        return `<row r="${r}"${ht}>${body}</row>`;
      }).join('');
      const view = freezeRow > 0
        ? `<sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freezeRow + 1}" sqref="A${freezeRow + 1}"/></sheetView>`
        : `<sheetView showGridLines="0" workbookViewId="0"/>`;
      const colXml = cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews>${view}</sheetViews>
<sheetFormatPr defaultColWidth="12.63" defaultRowHeight="15.75"/>
<cols>${colXml}</cols>
<sheetData>${data}</sheetData>
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
${drawing ? '<drawing r:id="rId1"/>' : ''}
</worksheet>`;
    },
  };
  return api;
}

// ─── Data preparation ────────────────────────────────────────────────────────
export function prepareReport(d) {
  const data = d || {};
  const model = buildPnlModel(data);
  const scamKeys = new Set(
    (Array.isArray(data.possiblyScam) ? data.possiblyScam : []).map((s) => assetKey(s.asset, s.issuer)),
  );

  // Positions (scam-flagged tokens are hidden, as on the PnL screen), highest value first.
  const positions = (Array.isArray(data.positions) ? data.positions : [])
    .filter((p) => !scamKeys.has(assetKey(p.asset, p.issuer)))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => ((num(b.p.currentValue) ?? -Infinity) - (num(a.p.currentValue) ?? -Infinity)) || a.i - b.i)
    .map(({ p }) => ({
      asset: p.asset || '—',
      issuer: p.issuer,
      label: p.label || p.asset || '—',
      remaining: num(p.remaining) ?? 0,
      avgCost: num(p.avgCost) ?? 0,
      currentPrice: num(p.currentPrice),
      currentValue: num(p.currentValue) ?? 0,
      unrealized: num(p.unrealized) ?? 0,
      realized: num(p.realizedPnL) ?? num(p.realized) ?? 0,
      openingAmount: num(p.openingAmount),
      openingCostPerUnit: num(p.openingCostPerUnit),
    }));

  // Opening balances: explicit values on the position, else the engine's auto cost basis.
  const auto = data.autoCostBasis && typeof data.autoCostBasis === 'object' ? Object.values(data.autoCostBasis) : [];
  const autoByKey = new Map(auto.map((a) => [assetKey(a.asset, a.issuer), a]));
  const autoByAsset = new Map(auto.map((a) => [a.asset, a]));
  positions.forEach((pos) => {
    const a = autoByKey.get(assetKey(pos.asset, pos.issuer)) || autoByAsset.get(pos.asset);
    pos.openingAmount = pos.openingAmount ?? num(a?.amount);
    pos.openingCostPerUnit = pos.openingCostPerUnit ?? num(a?.price);
  });

  const trades = (Array.isArray(data.trades) ? data.trades : [])
    .map((t, i) => ({ t, i }))
    .sort((a, b) => dateOnly(a.t.date).localeCompare(dateOnly(b.t.date)) || a.i - b.i)
    .map(({ t }) => {
      const type = String(t.type || '').toUpperCase();
      const asset = tradeAsset(t);
      const isDefi = String(t.category || '').toLowerCase() === 'defi' || (!t.category && asset === 'SOROBAN');
      let action = String(t.action || type).replace(/\s+/g, ' ').trim();
      if (t.label && t.label !== asset && !action.includes(t.label)) action += ` (${t.label})`;
      else if (type === 'SWAP' && asset && !action.includes('(')) action += ` (${asset})`;
      const pnl = num(t.pnlNum) ?? parseMoney(t.pnl);
      return {
        date: dateOnly(t.date),
        type,
        category: isDefi ? 'DeFi' : 'Spot',
        action,
        asset,
        amountText: String(t.amount ?? ''),
        amount: parseMoney(t.amount),
        price: parseMoney(t.price),
        value: parseMoney(t.usdc ?? t.value),
        pnl: pnl || null,
        source: t.source ?? '',
      };
    });

  // Disposals: sells, and swaps that realized P&L. Full-precision amount and
  // proceeds come from the engine's disposal row when it has them.
  const engineDisposals = Array.isArray(data.disposals) ? data.disposals : [];
  const used = new Set();
  const disposals = trades
    .filter((t) => t.type === 'SELL' || (t.type === 'SWAP' && t.pnl))
    .map((t) => {
      const k = engineDisposals.findIndex((x, j) => !used.has(j) &&
        x?.asset === t.asset && dateOnly(x?.date) === t.date &&
        Math.abs((num(x?.pnl) ?? NaN) - (t.pnl ?? 0)) < 1e-9);
      const x = k >= 0 ? engineDisposals[k] : null;
      if (k >= 0) used.add(k);
      return {
        date: t.date,
        asset: t.asset,
        amount: num(x?.amount) ?? num(x?.amountSold) ?? t.amount ?? 0,
        proceeds: num(x?.proceeds) ?? t.value ?? 0,
        pnl: t.pnl ?? 0,
      };
    });

  const vaults = (Array.isArray(data.defiPositions) ? data.defiPositions : []).map((v) => ({
    label: v.label || v.asset || '—',
    asset: v.asset || '—',
    deposited: num(v.deposited) ?? 0,
    withdrawn: num(v.withdrawn) ?? 0,
    costBasis: num(v.costBasis) ?? 0,
    shares: num(v.shares) ?? 0,
    sharePrice: num(v.currentPrice),
    currentValue: num(v.currentValue) ?? 0,
    pnl: num(v.pnl) ?? 0,
  }));

  const activeDays = num(data.activeDays) ?? new Set(trades.map((t) => t.date).filter(Boolean)).size;
  const winRate = num(data.winRate);
  const stats = {
    totalTrades: trades.length || num(data.tradeCount) || 0,
    disposals: disposals.length,
    winRate: winRate === null ? null : winRate / 100,
    activeDays,
    mostTraded: data.mostTradedAsset || '—',
    rawLegs: num(data.rawCount) ?? trades.length,
    filtered: (num(data.skippedCount) ?? num(data.scamCount) ?? 0) + (num(data.noPriceCount) ?? 0),
  };

  return {
    hero: model.hero,
    usdcSpent: num(data.usdcSpent),
    usdcReceived: num(data.usdcReceived),
    netUSDCFlow: num(data.netUSDCFlow),
    positions,
    trades,
    disposals,
    vaults,
    stats,
  };
}

// ─── Sheet layouts ───────────────────────────────────────────────────────────
// Row numbers other sheets point at (totals), worked out before building.
function layout(rep) {
  const cbStart = 5;
  const cbRows = Math.max(rep.positions.length, 1);
  const dpStart = 5;
  const dpRows = Math.max(rep.disposals.length, 1);
  const tlStart = 3;
  const tlRows = Math.max(rep.trades.length, 1);
  const dvStart = 3;
  const dvRows = Math.max(rep.vaults.length, 1);
  return {
    cb: { start: cbStart, end: cbStart + cbRows - 1, total: cbStart + cbRows },
    dp: { start: dpStart, end: dpStart + dpRows - 1, total: dpStart + dpRows },
    tl: { start: tlStart, end: tlStart + tlRows - 1, total: tlStart + tlRows },
    dv: { start: dvStart, end: dvStart + dvRows - 1, total: dvStart + dvRows },
  };
}

// Cost per unit typed on Cost Basis (first row of that asset, like VLOOKUP).
const costPerUnitFor = (rep, asset) => rep.positions.find((p) => p.asset === asset)?.openingCostPerUnit ?? 0;

function costBasisCached(rep) {
  let opening = 0;
  let adjusted = 0;
  rep.positions.forEach((p) => {
    const has = p.openingAmount !== null && p.openingCostPerUnit !== null;
    const open = has ? p.openingAmount * p.openingCostPerUnit : 0;
    opening += open;
    if (has) adjusted += p.remaining * Number((p.currentPrice ?? 0).toFixed(6)) - open;
  });
  return { opening, adjusted };
}

function disposalsCached(rep) {
  return rep.disposals.reduce((s, x) => s + (x.proceeds - x.amount * costPerUnitFor(rep, x.asset)), 0);
}

function buildSummary(rep, meta, L, look, sst) {
  const sh = makeSheet(sst);
  const { hero } = rep;

  sh.height(1, 42); sh.band(1, 1, 8, 'SwiftEx  |  Stellar Portfolio & P&L Report', look.title);
  sh.height(2, 21.75);
  sh.band(2, 1, 8, `Wallet: ${meta.address || '—'}   |   Period: ${meta.period}   |   Generated: ${meta.generated}`, look.subtitle);
  sh.height(3, 9.75);
  sh.height(4, 30);
  sh.band(4, 1, 8,
    'Note: If you held tokens before this period started, enter opening balances & purchase prices in the highlighted cells on "Cost Basis". Disposals and Adjusted P&L recalculate automatically.',
    look.note());
  sh.height(5, 9.75);

  // KPI cards
  const defiValue = sumOf(rep.vaults, (v) => v.currentValue);
  const kpis = [
    [hero.valueLabel === 'Net portfolio value' ? 'NET PORTFOLIO VALUE' : 'PORTFOLIO VALUE', hero.value, false],
    ['DEFI VAULTS', null, false, `'DeFi Vaults'!H${L.dv.total}`, defiValue],
    ['TOTAL P&L', hero.totalPnL, true],
    ['REALIZED P&L', hero.realized, true],
    ['UNREALIZED P&L', hero.unrealized, true],
    ['USDC SPENT', rep.usdcSpent, false],
    ['USDC RECEIVED', rep.usdcReceived, false],
    ['NET USDC FLOW', rep.netUSDCFlow, true],
  ];
  sh.height(6, 21.75); sh.height(7, 33.75);
  kpis.forEach(([label, v, colored, formula, cached], i) => {
    const c = i + 1;
    sh.str(6, c, label, look.kpiLabel);
    if (formula) sh.fx(7, c, formula, cached, look.kpiValue(cached, colored));
    else sh.numOrDash(7, c, v, look.kpiValue(v, colored));
  });
  sh.height(8, 12);

  // Cost-basis adjusted figures (follow the editable sheets).
  const adjRealized = disposalsCached(rep);
  const adjUnrealized = costBasisCached(rep).adjusted;
  sh.height(9, 24);
  sh.band(9, 1, 7, 'Cost-Basis Adjusted Realized P&L (auto-linked from Disposals)', look.adjLabel);
  sh.fx(9, 8, `Disposals!H${L.dp.total}`, adjRealized, look.adjValue(adjRealized));
  sh.height(10, 24);
  sh.band(10, 1, 7, 'Cost-Basis Adjusted Unrealized P&L (auto-linked from Cost Basis)', look.adjLabel);
  sh.fx(10, 8, `'Cost Basis'!G${L.cb.total}`, adjUnrealized, look.adjValue(adjUnrealized));
  sh.height(11, 13.5);

  // Activity overview
  sh.height(12, 25.5);
  sh.band(12, 1, 3, 'Activity Overview', look.section);
  const st = rep.stats;
  const statRows = [
    ['Total Trades', st.totalTrades, NF.int],
    ['Disposal Events (Taxable)', st.disposals, NF.int],
    ['Win Rate', st.winRate, NF.pct],
    ['Active Trading Days', st.activeDays, NF.int],
    ['Most Traded Asset', st.mostTraded, null],
    ['Raw On-Chain Trade Legs', st.rawLegs, NF.int],
    ['Filtered Scam / Unpriced', st.filtered, NF.int],
  ];
  statRows.forEach(([label, v, nf], i) => {
    const r = 13 + i;
    const alt = i % 2 === 1;
    sh.height(r, 21.75);
    sh.band(r, 1, 2, label, look.text(alt));
    if (nf === null) {
      sh.str(r, 3, v, look.name(alt));
    } else if (nf === NF.pct) {
      if (v === null) sh.str(r, 3, '—', look.value(alt, NF.gen, { b: true, color: C.navy }));
      else sh.num(r, 3, v, look.pct(v >= 0.5 ? 1 : -1));
    } else {
      sh.num(r, 3, v, look.value(alt, nf, { b: true, color: C.navy }));
    }
  });
  sh.height(20, 15.75);

  // Open positions
  let r = 21;
  sh.height(r, 25.5);
  sh.band(r, 1, 7, 'Open Positions Breakdown', look.section);
  r += 1;
  sh.height(r, 25.5);
  ['Asset', 'Quantity Held', 'Avg Cost ($)', 'Current Price ($)', 'Current Value ($)', 'Unrealized P&L ($)', 'Realized P&L ($)']
    .forEach((h, i) => sh.str(r, i + 1, h, look.head(i === 0 ? 'left' : 'right')));
  const posStart = r + 1;
  if (rep.positions.length === 0) {
    r += 1; sh.height(r, 21.75);
    sh.band(r, 1, 7, 'No positions in this period.', look.text(false));
  }
  rep.positions.forEach((p, i) => {
    r += 1;
    const alt = i % 2 === 1;
    sh.height(r, 21.75);
    sh.str(r, 1, `${p.asset} (${p.label})`, look.name(alt));
    sh.num(r, 2, p.remaining, look.value(alt, NF.qty));
    sh.num(r, 3, p.avgCost, look.value(alt, NF.usd4));
    sh.num(r, 4, p.currentPrice, look.value(alt, NF.usd4));
    sh.num(r, 5, p.currentValue, look.value(alt, NF.usd2));
    sh.num(r, 6, p.unrealized, look.pnl(alt, p.unrealized));
    sh.num(r, 7, p.realized, look.pnl(alt, p.realized));
  });
  const posEnd = r;
  r += 1;
  sh.height(r, 24);
  sh.str(r, 1, 'TOTAL', look.total());
  [2, 3, 4].forEach((c) => sh.str(r, c, '', look.total()));
  const tv = sumOf(rep.positions, (p) => p.currentValue);
  const tu = sumOf(rep.positions, (p) => p.unrealized);
  const tr = sumOf(rep.positions, (p) => p.realized);
  sh.fx(r, 5, `SUM(E${posStart}:E${posEnd})`, tv, look.totalMoney(tv, false));
  sh.fx(r, 6, `SUM(F${posStart}:F${posEnd})`, tu, look.totalMoney(tu, true));
  sh.fx(r, 7, `SUM(G${posStart}:G${posEnd})`, tr, look.totalMoney(tr, true));
  const chart = rep.positions.length
    ? { catRef: `Summary!$A$${posStart}:$A$${posEnd}`, unrRef: `Summary!$F$${posStart}:$F$${posEnd}`, rzRef: `Summary!$G$${posStart}:$G$${posEnd}` }
    : null;

  // DeFi vaults
  r += 1; sh.height(r, 15.75);
  r += 1; sh.height(r, 25.5);
  sh.band(r, 1, 8, 'DeFi Vaults Breakdown', look.section);
  r += 1; sh.height(r, 25.5);
  ['Vault', 'Asset', 'Deposited ($)', 'Withdrawn ($)', 'Cost Basis ($)', 'Current Value ($)', 'Yield P&L ($)', 'ROI %']
    .forEach((h, i) => sh.str(r, i + 1, h, look.head(i < 2 ? 'left' : 'right')));
  const vStart = r + 1;
  if (rep.vaults.length === 0) {
    r += 1; sh.height(r, 21.75);
    sh.band(r, 1, 8, 'No DeFi vault positions in this period.', look.text(false));
  }
  rep.vaults.forEach((v, i) => {
    r += 1;
    const alt = i % 2 === 1;
    sh.height(r, 21.75);
    sh.str(r, 1, v.label, look.name(alt));
    sh.str(r, 2, v.asset, look.text(alt));
    sh.num(r, 3, v.deposited, look.value(alt, NF.usd2));
    sh.num(r, 4, v.withdrawn, look.value(alt, NF.usd2));
    sh.num(r, 5, v.costBasis, look.value(alt, NF.usd2));
    sh.num(r, 6, v.currentValue, look.value(alt, NF.usd2));
    sh.num(r, 7, v.pnl, look.pnl(alt, v.pnl));
    const roi = v.costBasis > 0 ? v.pnl / v.costBasis : 0;
    sh.fx(r, 8, `IF(E${r}>0,G${r}/E${r},0)`, roi, look.pct(roi));
  });
  const vEnd = r;
  r += 1; sh.height(r, 24);
  sh.str(r, 1, 'TOTAL', look.total());
  sh.str(r, 2, '', look.total());
  const vt = {
    dep: sumOf(rep.vaults, (v) => v.deposited), wd: sumOf(rep.vaults, (v) => v.withdrawn),
    cost: sumOf(rep.vaults, (v) => v.costBasis), val: sumOf(rep.vaults, (v) => v.currentValue),
    pnl: sumOf(rep.vaults, (v) => v.pnl),
  };
  sh.fx(r, 3, `SUM(C${vStart}:C${vEnd})`, vt.dep, look.totalMoney(vt.dep, false));
  sh.fx(r, 4, `SUM(D${vStart}:D${vEnd})`, vt.wd, look.totalMoney(vt.wd, false));
  sh.fx(r, 5, `SUM(E${vStart}:E${vEnd})`, vt.cost, look.totalMoney(vt.cost, false));
  sh.fx(r, 6, `SUM(F${vStart}:F${vEnd})`, vt.val, look.totalMoney(vt.val, false));
  sh.fx(r, 7, `SUM(G${vStart}:G${vEnd})`, vt.pnl, look.totalMoney(vt.pnl, true));
  const vRoi = vt.cost > 0 ? vt.pnl / vt.cost : 0;
  sh.fx(r, 8, `IF(E${r}>0,G${r}/E${r},0)`, vRoi, look.pct(vRoi));

  // How to read
  r += 1; sh.height(r, 15.75);
  r += 1; sh.height(r, 25.5);
  sh.band(r, 1, 8, 'How to Read This Report', look.section);
  [
    'Realized P&L: Profit or loss locked in from completed sells and swaps during this period.',
    'Unrealized P&L: Paper profit or loss on tokens still held based on current market prices.',
    'Cost Basis Sheet: Edit the yellow cells if you owned tokens before the selected start date.',
    'Disposals Sheet: Tax-ready breakdown of every sell event, auto-linked to Cost Basis.',
  ].forEach((line) => {
    r += 1; sh.height(r, 19.5);
    sh.band(r, 1, 8, line, look.howTo);
  });

  return { xml: sh.xml({ cols: [28, 16, 16, 17, 18, 18, 18, 18], drawing: !!chart }), chart };
}

function buildCostBasis(rep, L, look, sst) {
  const sh = makeSheet(sst);
  sh.height(1, 39.75); sh.band(1, 1, 7, 'Cost Basis  |  Opening Balances (Editable)', look.title);
  sh.height(2, 33.75);
  sh.band(2, 1, 7,
    'INSTRUCTIONS: For assets held BEFORE this report period, enter opening quantity (Column D) and purchase price in USD (Column E). Leave blank if bought within this period. Summary & Disposals update automatically.',
    look.note());
  sh.height(3, 9.75);
  sh.height(4, 33.75);
  ['Asset', 'Issuer', 'Current Holdings\n(Wallet Qty)', 'Opening Quantity\n(Edit Here)', 'Cost Per Unit ($)\n(Edit Here)', 'Opening Cost\nBasis ($)', 'Adjusted Unrealized\nP&L ($)']
    .forEach((h, i) => sh.str(4, i + 1, h, look.head(i < 2 ? 'left' : 'right')));

  const list = rep.positions.length ? rep.positions : [null];
  list.forEach((p, i) => {
    const r = L.cb.start + i;
    const alt = i % 2 === 1;
    sh.height(r, 21.75);
    if (p) {
      sh.str(r, 1, p.asset, look.name(alt));
      sh.str(r, 2, shortIssuer(p.issuer), look.text(alt));
      sh.num(r, 3, p.remaining, look.value(alt, NF.qty));
    } else {
      sh.str(r, 1, '', look.name(alt)); sh.str(r, 2, '', look.text(alt)); sh.blank(r, 3, look.value(alt, NF.qty));
    }
    const qty = p?.openingAmount ?? null;
    const cpu = p?.openingCostPerUnit ?? null;
    sh.num(r, 4, qty, look.editable(NF.qty));
    sh.num(r, 5, cpu, look.editable(NF.usd4));
    const has = qty !== null && cpu !== null;
    const price = Number((p?.currentPrice ?? 0).toFixed(6));
    sh.fx(r, 6, `IFERROR(D${r}*E${r},0)`, has ? qty * cpu : 0, look.formula(NF.usd2));
    sh.fx(r, 7, `IF(AND(D${r}<>"",E${r}<>""),IFERROR(C${r}*${price}-D${r}*E${r},0),0)`,
      has ? (p.remaining * price) - qty * cpu : 0, look.formula(NF.usd2));
  });

  const t = L.cb.total;
  const cached = costBasisCached(rep);
  sh.height(t, 24);
  [1, 2, 3, 4, 5].forEach((c) => sh.str(t, c, c === 1 ? 'TOTAL' : '', look.total()));
  sh.fx(t, 6, `SUM(F${L.cb.start}:F${L.cb.end})`, cached.opening, look.total('right', NF.usd2));
  sh.fx(t, 7, `SUM(G${L.cb.start}:G${L.cb.end})`, cached.adjusted, look.total('right', NF.usd2));

  sh.height(t + 2, 21.75);
  sh.band(t + 2, 1, 7,
    'Only Columns D & E (yellow) are for manual input. Disposals pulls Cost Per Unit via VLOOKUP on Asset (Col A -> Col E).',
    look.howTo);

  return sh.xml({ cols: [16, 24, 18, 20, 20, 20, 22], freezeRow: 4 });
}

function buildDisposals(rep, L, look, sst) {
  const sh = makeSheet(sst);
  sh.height(1, 39.75); sh.band(1, 1, 8, 'Disposals  |  Tax-Ready Realized Gains & Losses', look.title);
  sh.height(2, 30);
  sh.band(2, 1, 8,
    'Cost Per Unit (Column F) pulls automatically from the "Cost Basis" sheet via VLOOKUP. Update the yellow cells on Cost Basis to adjust all realized gains here.',
    look.note());
  sh.height(3, 9.75);
  sh.height(4, 33.75);
  ['Date', 'Asset', 'Amount Sold', 'Proceeds ($)', 'Reported P&L ($)', 'Cost Per Unit ($)\n(from Cost Basis)', 'Cost Basis ($)', 'Adjusted P&L ($)']
    .forEach((h, i) => sh.str(4, i + 1, h, look.head(i < 2 ? 'left' : 'right')));

  if (rep.disposals.length === 0) {
    sh.height(L.dp.start, 21.75);
    sh.band(L.dp.start, 1, 8, 'No disposal events in this period.', look.text(false));
  }
  rep.disposals.forEach((x, i) => {
    const r = L.dp.start + i;
    const alt = i % 2 === 1;
    const cpu = costPerUnitFor(rep, x.asset);
    const adj = x.proceeds - x.amount * cpu;
    sh.height(r, 21.75);
    sh.str(r, 1, x.date, look.text(alt));
    sh.str(r, 2, x.asset, look.name(alt));
    sh.num(r, 3, x.amount, look.value(alt, NF.qty));
    sh.num(r, 4, x.proceeds, look.value(alt, usdFmt(x.proceeds)));
    sh.num(r, 5, x.pnl, look.pnl(alt, x.pnl));
    sh.fx(r, 6, `IFERROR(VLOOKUP(B${r},'Cost Basis'!$A:$E,5,FALSE),0)`, cpu, look.formula(NF.usd4));
    sh.fx(r, 7, `C${r}*F${r}`, x.amount * cpu, look.formula(NF.usd2));
    sh.fx(r, 8, `D${r}-G${r}`, adj, look.formulaPnl(adj));
  });

  const t = L.dp.total;
  const { start: s, end: e } = L.dp;
  const amt = sumOf(rep.disposals, (x) => x.amount);
  const proc = sumOf(rep.disposals, (x) => x.proceeds);
  const pnl = sumOf(rep.disposals, (x) => x.pnl);
  const cb = sumOf(rep.disposals, (x) => x.amount * costPerUnitFor(rep, x.asset));
  const adj = disposalsCached(rep);
  sh.height(t, 24);
  sh.str(t, 1, 'TOTAL', look.total());
  sh.str(t, 2, '', look.total());
  sh.fx(t, 3, `SUM(C${s}:C${e})`, amt, look.total('right', NF.qty));
  sh.fx(t, 4, `SUM(D${s}:D${e})`, proc, look.totalMoney(proc, false));
  sh.fx(t, 5, `SUM(E${s}:E${e})`, pnl, look.totalMoney(pnl, true));
  sh.str(t, 6, '', look.total());
  sh.fx(t, 7, `SUM(G${s}:G${e})`, cb, look.totalMoney(cb, false));
  sh.fx(t, 8, `SUM(H${s}:H${e})`, adj, look.totalMoney(adj, true));

  return sh.xml({ cols: [14, 14, 16, 16, 16, 20, 16, 18], freezeRow: 4 });
}

function buildTradeLog(rep, L, look, sst) {
  const sh = makeSheet(sst);
  sh.height(1, 39.75); sh.band(1, 1, 9, 'Full Trade Log  |  Chronological Record', look.title);
  sh.height(2, 25.5);
  ['Date', 'Type', 'Category', 'Action', 'Amount', 'Price ($)', 'Value ($)', 'Realized P&L ($)', 'Price Source']
    .forEach((h, i) => sh.str(2, i + 1, h, look.head(i >= 5 && i <= 7 ? 'right' : 'left')));

  if (rep.trades.length === 0) {
    sh.height(L.tl.start, 21);
    sh.band(L.tl.start, 1, 9, 'No trades in this period.', look.text(false));
  }
  rep.trades.forEach((t, i) => {
    const r = L.tl.start + i;
    const alt = i % 2 === 1;
    sh.height(r, 21);
    sh.str(r, 1, t.date, look.text(alt));
    sh.str(r, 2, t.type, look.badge(t.type));
    sh.str(r, 3, t.category, look.text(alt));
    sh.str(r, 4, t.action, look.text(alt));
    sh.str(r, 5, t.amountText, look.text(alt));
    sh.num(r, 6, t.price, look.value(alt, NF.usd4));
    sh.num(r, 7, t.value, look.value(alt, usdFmt(t.value)));
    if (t.pnl) sh.num(r, 8, t.pnl, look.pnl(alt, t.pnl));
    else sh.blank(r, 8, look.value(alt, NF.usd2));
    sh.str(r, 9, t.source, look.text(alt));
  });

  const t = L.tl.total;
  const val = sumOf(rep.trades, (x) => x.value);
  const pnl = sumOf(rep.trades, (x) => x.pnl);
  sh.height(t, 24);
  sh.str(t, 1, `TOTAL (${rep.trades.length} trades)`, look.total());
  [2, 3, 4, 5, 6].forEach((c) => sh.str(t, c, '', look.total()));
  sh.fx(t, 7, `SUM(G${L.tl.start}:G${L.tl.end})`, val, look.totalMoney(val, false));
  sh.fx(t, 8, `SUM(H${L.tl.start}:H${L.tl.end})`, pnl, look.totalMoney(pnl, true));
  sh.str(t, 9, '', look.total());

  return sh.xml({ cols: [14, 10, 11, 22, 34, 15, 14, 16, 52], freezeRow: 2 });
}

function buildDefiVaults(rep, L, look, sst) {
  const sh = makeSheet(sst);
  sh.height(1, 39.75); sh.band(1, 1, 10, 'DeFi & Yield Vault Positions', look.title);
  sh.height(2, 25.5);
  ['Vault', 'Asset', 'Deposited ($)', 'Withdrawn ($)', 'Cost Basis ($)', 'Vault Shares', 'Share NAV ($)', 'Current Value ($)', 'Yield P&L ($)', 'ROI %']
    .forEach((h, i) => sh.str(2, i + 1, h, look.head(i < 2 ? 'left' : 'right')));

  if (rep.vaults.length === 0) {
    sh.height(L.dv.start, 21.75);
    sh.band(L.dv.start, 1, 10, 'No DeFi vault positions in this period.', look.text(false));
  }
  rep.vaults.forEach((v, i) => {
    const r = L.dv.start + i;
    const alt = i % 2 === 1;
    sh.height(r, 21.75);
    sh.str(r, 1, v.label, look.name(alt));
    sh.str(r, 2, v.asset, look.text(alt));
    sh.num(r, 3, v.deposited, look.value(alt, NF.usd2));
    sh.num(r, 4, v.withdrawn, look.value(alt, NF.usd2));
    sh.num(r, 5, v.costBasis, look.value(alt, NF.usd2));
    sh.num(r, 6, v.shares, look.value(alt, NF.qty));
    sh.num(r, 7, v.sharePrice, look.value(alt, NF.usd4));
    sh.num(r, 8, v.currentValue, look.value(alt, NF.usd2));
    sh.num(r, 9, v.pnl, look.pnl(alt, v.pnl));
    const roi = v.costBasis > 0 ? v.pnl / v.costBasis : 0;
    sh.fx(r, 10, `IF(E${r}>0,I${r}/E${r},0)`, roi, look.pct(roi));
  });

  const t = L.dv.total;
  const { start: s, end: e } = L.dv;
  const dep = sumOf(rep.vaults, (v) => v.deposited);
  const wd = sumOf(rep.vaults, (v) => v.withdrawn);
  const cost = sumOf(rep.vaults, (v) => v.costBasis);
  const val = sumOf(rep.vaults, (v) => v.currentValue);
  const pnl = sumOf(rep.vaults, (v) => v.pnl);
  sh.height(t, 24);
  sh.str(t, 1, 'TOTAL', look.total());
  sh.str(t, 2, '', look.total());
  sh.fx(t, 3, `SUM(C${s}:C${e})`, dep, look.totalMoney(dep, false));
  sh.fx(t, 4, `SUM(D${s}:D${e})`, wd, look.totalMoney(wd, false));
  sh.fx(t, 5, `SUM(E${s}:E${e})`, cost, look.totalMoney(cost, false));
  sh.str(t, 6, '', look.total());
  sh.str(t, 7, '', look.total());
  sh.fx(t, 8, `SUM(H${s}:H${e})`, val, look.totalMoney(val, false));
  sh.fx(t, 9, `SUM(I${s}:I${e})`, pnl, look.totalMoney(pnl, true));
  const roi = cost > 0 ? pnl / cost : 0;
  sh.fx(t, 10, `IF(E${t}>0,I${t}/E${t},0)`, roi, look.pct(roi));

  return sh.xml({ cols: [28, 12, 15, 15, 15, 16, 15, 16, 15, 12], freezeRow: 2 });
}

// ─── Chart (Summary: unrealized vs realized per position) ────────────────────
function chartXml({ catRef, unrRef, rzRef }) {
  const txt = (sz, color, b = 1) =>
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="${b}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const ser = (idx, name, color, valRef) =>
    `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/><c:tx><c:v>${xe(name)}</c:v></c:tx>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:invertIfNegative val="0"/><c:cat><c:strRef><c:f>${catRef}</c:f></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${valRef}</c:f></c:numRef></c:val></c:ser>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<c:roundedCorners val="0"/>
<c:chart>
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100" b="1"><a:solidFill><a:srgbClr val="${C.navy}"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="1100" b="1"><a:solidFill><a:srgbClr val="${C.navy}"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>Position P&amp;L Breakdown (USD)</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>
<c:autoTitleDeleted val="0"/>
<c:plotArea><c:layout/>
<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>
${ser(0, 'Unrealized P&L', '165AF6', unrRef)}
${ser(1, 'Realized P&L', '10B981', rzRef)}
<c:gapWidth val="150"/><c:axId val="1434379534"/><c:axId val="1788798625"/></c:barChart>
<c:catAx><c:axId val="1434379534"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txt(800, C.slate)}<c:crossAx val="1788798625"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
<c:valAx><c:axId val="1788798625"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="B7B7B7"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="&quot;$&quot;#,##0.0000" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txt(800, C.slate)}<c:crossAx val="1434379534"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
</c:plotArea>
<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${txt(800, '475569')}</c:legend>
<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>
</c:chart>
<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>
</c:chartSpace>`;
}

// Next to Activity Overview (column D, row 12), as in the reference report.
const DRAWING_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
<xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>152400</xdr:colOff><xdr:row>11</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="6629400" cy="2457450"/>
<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame>
<xdr:clientData/></xdr:oneCellAnchor>
</xdr:wsDr>`;

const rel = (id, type, target) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const rels = (...items) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`;

/**
 * @param {object} d      /pnl engine response (`res.data`)
 * @param {object} meta   { address, period, generatedAt: Date }
 * @returns {Uint8Array}  .xlsx file bytes
 */
export function buildPnlWorkbook(d, { address, period, generatedAt = new Date() } = {}) {
  const rep = prepareReport(d);
  const L = layout(rep);
  const styles = makeStyles();
  const look = makeLook(styles);
  const sst = makeSST();
  const meta = {
    address: address || d?.address || '',
    period: period || '—',
    generated: fmtLongDate(generatedAt),
  };

  const summary = buildSummary(rep, meta, L, look, sst);
  const sheets = [
    ['Summary', summary.xml],
    ['Cost Basis', buildCostBasis(rep, L, look, sst)],
    ['Disposals', buildDisposals(rep, L, look, sst)],
    ['Trade Log', buildTradeLog(rep, L, look, sst)],
    ['DeFi Vaults', buildDefiVaults(rep, L, look, sst)],
  ];
  const hasChart = !!summary.chart;

  const ct = 'application/vnd.openxmlformats-officedocument';
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="${ct}.spreadsheetml.sheet.main+xml"/>
${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/sharedStrings.xml" ContentType="${ct}.spreadsheetml.sharedStrings+xml"/>
<Override PartName="/xl/styles.xml" ContentType="${ct}.spreadsheetml.styles+xml"/>
${hasChart ? `<Override PartName="/xl/drawings/drawing1.xml" ContentType="${ct}.drawing+xml"/>
<Override PartName="/xl/charts/chart1.xml" ContentType="${ct}.drawingml.chart+xml"/>` : ''}
</Types>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${sheets.map(([name], i) => `<sheet name="${xe(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const n = sheets.length;
  const files = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels(rel('rId1', 'officeDocument', 'xl/workbook.xml'))),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(rels(
      ...sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)),
      rel(`rId${n + 1}`, 'styles', 'styles.xml'),
      rel(`rId${n + 2}`, 'sharedStrings', 'sharedStrings.xml'),
    )),
    'xl/styles.xml': strToU8(styles.xml()),
    'xl/sharedStrings.xml': strToU8(sst.xml()),
  };
  sheets.forEach(([, xml], i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(xml); });
  if (hasChart) {
    files['xl/worksheets/_rels/sheet1.xml.rels'] = strToU8(rels(rel('rId1', 'drawing', '../drawings/drawing1.xml')));
    files['xl/drawings/drawing1.xml'] = strToU8(DRAWING_XML);
    files['xl/drawings/_rels/drawing1.xml.rels'] = strToU8(rels(rel('rId1', 'chart', '../charts/chart1.xml')));
    files['xl/charts/chart1.xml'] = strToU8(chartXml(summary.chart));
  }
  return zipSync(files, { level: 6 });
}
