// Liquidation-price estimate for the "Add margin" sheet (pure, unit tested, display only).
// Same model as the alerts server:
//   equity      = collateral + unrealized PnL           (uPnL = qty × (price − entry))
//   maintenance = maintMargin scaled with the price     (maint(P) = maintMargin × P / mark)
//   liquidation when maintenance / equity = 1
// Solving collateral + qty × (P − entry) = k × P with k = maintMargin / mark (per unit of price):
//   P = (collateral − qty × entry) / (k − qty)
// qty is signed: + long, − short.
//   isolated: collateral = the position's isolatedWallet
//   cross:    collateral = Σ balance × price × discount of the cross assets
//             + Σ (uPnL − maintMargin) of the OTHER cross positions (their prices held still)

const num = (v) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

// -> liquidation price (number) or null when there is none (e.g. a fully covered short/long).
export const estimateLiqPrice = ({ qty, entry, mark, maintMargin, collateral }) => {
  const q = num(qty);
  const e = num(entry);
  const m = num(mark);
  const mm = num(maintMargin);
  const c = num(collateral);
  if (!q || e === null || !m || m <= 0 || mm === null || mm < 0 || c === null) return null;
  const k = mm / m;
  const den = k - q;
  if (den === 0) return null;
  const p = (c - q * e) / den;
  return Number.isFinite(p) && p > 0 ? p : null;
};

// Collateral needed so the liquidation price sits `pct` (0.03 = 3%) away from the mark:
// long -> mark × (1 − pct), short -> mark × (1 + pct). Inverse of estimateLiqPrice.
export const collateralForLiq = ({ qty, entry, mark, maintMargin, liqPrice }) => {
  const q = num(qty);
  const e = num(entry);
  const m = num(mark);
  const mm = num(maintMargin);
  const p = num(liqPrice);
  if (!q || e === null || !m || m <= 0 || mm === null || p === null) return null;
  return p * (mm / m - q) + q * e;
};

const ceilCents = (x) => Math.ceil(x * 100 - 1e-9) / 100;

// Extra margin needed to move the liquidation price `pct` away from the mark (0 when it already is).
export const marginNeededFor = (pos, pct) => {
  const q = num(pos.qty);
  const m = num(pos.mark);
  if (!q || !m) return null;
  const target = q > 0 ? m * (1 - pct) : m * (1 + pct);
  const need = collateralForLiq({ ...pos, liqPrice: target });
  if (need === null) return null;
  const extra = need - num(pos.collateral);
  return extra > 0 ? ceilCents(extra) : 0;
};

// Quick amounts for the sheet: what gets the liquidation price 3% / 10% / 20% away from the mark.
// Only positive amounts, at most `max` (isolated: available balance), duplicates removed.
// -> [{ pct, amount }]
export const QUICK_TARGETS = [0.03, 0.1, 0.2];
export const quickAmounts = (pos, { max = null, targets = QUICK_TARGETS, limit = 3 } = {}) => {
  const out = [];
  targets.forEach((pct) => {
    const amount = marginNeededFor(pos, pct);
    if (!amount || amount < 0.01) return;
    if (max !== null && amount > Number(max)) return;
    if (out.some((x) => x.amount === amount)) return;
    out.push({ pct, amount });
  });
  return out.slice(0, limit);
};

// Distance of the liquidation price from the mark, as a fraction (0.05 = 5%); null if unknown.
export const liqDistance = (liq, mark) => {
  const l = num(liq);
  const m = num(mark);
  if (!l || !m) return null;
  return Math.abs(m - l) / m;
};

// Collateral of one position as the server sees it, from a built snapshot account
// (alerts/snapshot.js: assets with price/discount, positions with maintMargin / isolatedWallet).
// `row` is the snapshot row of the position. -> { collateral, maintMargin } or null.
export const positionCollateral = (snapAccount, row) => {
  if (!snapAccount || !row) return null;
  if (row.marginType === "isolated") {
    return { collateral: num(row.isolatedWallet) || 0, maintMargin: num(row.maintMargin) || 0 };
  }
  const assets = snapAccount.assets || [];
  let c = assets.reduce((s, x) => {
    const bal = num(x.crossWalletBalance) || 0;
    return s + bal * (num(x.price) || 0) * (bal > 0 ? num(x.discount) || 0 : 1);
  }, 0);
  (snapAccount.positions || []).forEach((p) => {
    if (p === row || p.marginType === "isolated") return;
    const u = (num(p.positionAmt) || 0) * ((num(p.markPrice) || 0) - (num(p.entryPrice) || 0));
    c += u - (num(p.maintMargin) || 0);
  });
  return { collateral: c, maintMargin: num(row.maintMargin) || 0 };
};

// Liquidation before → after adding `amount`. `from` is Aster's own liquidation price when it has
// one (what the position row shows); the estimate's change is added to it so both numbers agree
// with the row. -> { from, to } (numbers) or null.
export const liqAfterAdding = (pos, amount, asterLiq = null) => {
  const add = num(amount);
  const before = estimateLiqPrice(pos);
  if (before === null) return null;
  const after = add && add > 0 ? estimateLiqPrice({ ...pos, collateral: num(pos.collateral) + add }) : before;
  const aster = num(asterLiq);
  const from = aster && aster > 0 ? aster : before;
  if (after === null) return { from, to: null }; // no liquidation price any more
  const to = from + (after - before);
  return { from, to: to > 0 ? to : null };
};

const signOf = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

// Everything the Add margin sheet needs for one position.
//   p           positionRisk row (positionAmt, entryPrice, markPrice, marginType, liquidationPrice…)
//   snapAccount built snapshot account (alerts/snapshot.js) of the same poll
// When Aster gives a liquidation price, the collateral is the one that reproduces it, so the
// sheet's "before" equals the position row and the quick amounts agree with Aster.
// -> { qty, entry, mark, maintMargin, collateral, isolated, asterLiq } or null
export const marginModelFor = (p, snapAccount) => {
  if (!p) return null;
  const qty = num(p.positionAmt);
  const entry = num(p.entryPrice);
  const mark = num(p.markPrice) || entry;
  if (!qty || entry === null || !mark) return null;
  const isolated = String(p.marginType || "").toLowerCase().startsWith("iso");
  const row = ((snapAccount && snapAccount.positions) || []).find(
    (r) => r.symbol === p.symbol && signOf(num(r.positionAmt)) === signOf(qty)
  );
  const pc = row ? positionCollateral(snapAccount, row) : null;
  const maintMargin = pc ? pc.maintMargin : num(p.maintMargin) || 0;
  const base = { qty, entry, mark, maintMargin };
  const asterLiq = num(p.liquidationPrice) > 0 ? num(p.liquidationPrice) : null;
  let collateral = pc ? pc.collateral : isolated ? num(p.isolatedWallet) : null;
  if (asterLiq) {
    const c = collateralForLiq({ ...base, liqPrice: asterLiq });
    if (c !== null) collateral = c;
  }
  if (collateral === null) return null;
  return { ...base, collateral, isolated, asterLiq };
};


// Liquidation price to show on a position row: Aster's own when it gives one (> 0), else the
// server-maths estimate (Aster's positionRisk can report "0" for isolated positions).
// -> number or null
export const displayLiqPrice = (p, snapAccount) => {
  if (!p) return null;
  const aster = num(p.liquidationPrice);
  if (aster && aster > 0) return aster;
  const model = marginModelFor(p, snapAccount);
  return model ? estimateLiqPrice(model) : null;
};
