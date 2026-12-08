// Pure helpers that turn a /pnl engine response into what the PnL screen shows.
//
// Every field is optional: older engines omit most of them. A missing value is
// returned as null so the screen can hide the section or show "—"; it is never
// turned into $0.

export const isNum = (v) =>
    v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));

const num = (v) => (isNum(v) ? Number(v) : null);

// Positions below this many shares are treated as fully closed (engine uses 1e-9).
const CLOSED_EPS = 1e-9;
// Holdings worth less than this are dust and are hidden from the list.
const DUST_USD = 0.01;

// The engine reports the native asset's issuer as null, "", or "native"
// depending on the field; normalise so asset+issuer lookups match.
const normIssuer = (issuer) => (!issuer || issuer === "native" ? "" : String(issuer));
export const assetKey = (asset, issuer) => `${asset || ""}::${normIssuer(issuer)}`;

const groupThousands = (s) => {
    const [int, dec] = s.split(".");
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return dec !== undefined ? `${grouped}.${dec}` : grouped;
};

// Money: 2 decimals with thousands separators. Tiny non-zero values keep two
// significant digits so they don't read as $0.00. Unknown → "—".
export const fmtMoney = (value, { sign = false } = {}) => {
    if (!isNum(value)) return "—";
    const n = Number(value);
    const abs = Math.abs(n);
    let body;
    if (abs > 0 && abs < 0.0001) body = "<0.0001";
    else if (abs > 0 && abs < 0.01) body = String(Number(abs.toPrecision(2)));
    else body = groupThousands(abs.toFixed(2));
    const rounded = abs > 0 && abs < 0.01 ? abs : Number(abs.toFixed(2));
    const prefix = n < 0 && rounded > 0 ? "-" : sign && n > 0 && rounded > 0 ? "+" : "";
    return `${prefix}$${body}`;
};

export const fmtPct = (value) => {
    if (!isNum(value)) return "—";
    const n = Number(value);
    const abs = Math.abs(n);
    if (abs > 0 && abs < 0.01) return `${n > 0 ? "+" : "-"}<0.01%`;
    const s = abs.toFixed(2);
    if (Number(s) === 0) return "0.00%";
    return `${n > 0 ? "+" : "-"}${s}%`;
};

// Token amounts: up to 4 decimals (trailing zeros dropped), grouped thousands.
export const fmtAmount = (value) => {
    if (!isNum(value)) return "—";
    const n = Number(value);
    const abs = Math.abs(n);
    const s = abs >= 1000 ? abs.toFixed(2) : abs >= 1 ? abs.toFixed(4) : abs.toPrecision(4);
    const trimmed = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
    return `${n < 0 ? "-" : ""}${groupThousands(trimmed)}`;
};

const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);

// Label for an asset: the engine's human label on the matching position, else
// the asset code. largestPosition / lowLiquidityAssets carry no label of their own.
const makeLabelLookup = (positions) => {
    const byKey = new Map();
    positions.forEach((p) => {
        if (p?.label) byKey.set(assetKey(p.asset, p.issuer), p.label);
    });
    return (asset, issuer) => byKey.get(assetKey(asset, issuer)) || asset || "—";
};

const buildHero = (d) => {
    const totalDebt = num(d.totalDebt);
    const hasDebt = totalDebt !== null && totalDebt > 0;
    // With debt the meaningful figure is assets minus debt.
    const value = hasDebt && isNum(d.netPortfolioValue)
        ? Number(d.netPortfolioValue)
        : num(d.totalPortfolioValue);
    const totalPnL = num(d.totalPnL);
    const costBasis = num(d.totalCostBasis);
    // Period P&L as a % of the cost basis still invested (open positions).
    const pnlPct = totalPnL !== null && costBasis !== null && costBasis > 0
        ? (totalPnL / costBasis) * 100
        : null;
    return {
        valueLabel: hasDebt ? "Net portfolio value" : "Portfolio value",
        value,
        totalPnL,
        pnlPct,
        realized: num(d.totalRealized),
        unrealized: num(d.totalUnrealized),
    };
};

const buildHoldings = (d, positions, scamKeys) => {
    const defiList = Array.isArray(d.defiPositions) ? d.defiPositions : [];
    const defiByKey = new Map(defiList.map((p) => [assetKey(p.asset, p.issuer), p]));

    let hiddenScam = 0;
    let hiddenDust = 0;
    const open = [];
    positions.forEach((p) => {
        if (!(Number(p.remaining) > CLOSED_EPS)) return;
        const key = assetKey(p.asset, p.issuer);
        if (scamKeys.has(key)) {
            hiddenScam += 1;
            return;
        }
        const value = num(p.currentValue);
        if (value !== null && value < DUST_USD) {
            hiddenDust += 1;
            return;
        }
        const defi = p.category === "defi" ? defiByKey.get(key) : null;
        const deposited = defi ? num(defi.deposited) : null;
        const withdrawn = defi ? num(defi.withdrawn) : null;
        const cost = isNum(p.avgCost) ? Number(p.remaining) * Number(p.avgCost) : null;
        // DeFi P&L includes yield already realized on partial withdrawals.
        const pnl = defi && isNum(defi.pnl) ? Number(defi.pnl) : num(p.unrealized);
        open.push({
            key,
            asset: p.asset,
            issuer: normIssuer(p.issuer),
            label: p.label || p.asset || "—",
            isDefi: p.category === "defi",
            amount: num(p.remaining),
            value,
            pnl,
            pnlPct: pnl !== null && cost !== null && cost > 0 ? (pnl / cost) * 100 : null,
            deposited,
            withdrawn,
            // Deposited minus withdrawn in the period. Compared with the value it
            // shows the gain; gross "deposited" alone read like a loss.
            netDeposited: deposited !== null && withdrawn !== null ? deposited - withdrawn : null,
            // Vault details (engine defiPositions), shown when an Earn row is opened.
            vault: defi
                ? {
                    shares: num(defi.shares),
                    sharePrice: num(defi.currentPrice),
                    costBasis: num(defi.costBasis),
                    realized: num(defi.realized),
                    unrealized: num(defi.unrealized),
                }
                : null,
            notValued: value === null,
            illiquid: !!p.illiquidWarning,
        });
    });
    // Highest value first; unvalued positions last.
    open.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));

    const closedDefi = defiList
        .filter((p) => !(Number(p.shares) > CLOSED_EPS))
        .map((p) => ({
            key: assetKey(p.asset, p.issuer),
            label: p.label || p.asset || "—",
            deposited: num(p.deposited),
            withdrawn: num(p.withdrawn),
            pnl: num(p.pnl),
            realized: num(p.realized),
        }));

    return { open, closedDefi, hiddenScam, hiddenDust };
};

const buildDebt = (d) => {
    const totalDebt = num(d.totalDebt);
    if (totalDebt === null || totalDebt <= 0) return null;
    const rows = (Array.isArray(d.debtPositions) ? d.debtPositions : [])
        .filter((p) => isNum(p.owed) && Number(p.owed) > 0)
        .map((p) => ({ key: String(p.issuer || p.label), label: p.label || "Debt", owed: Number(p.owed) }));
    return {
        totalDebt,
        debtPnL: num(d.debtPnL),
        netPnL: num(d.netPnL),
        rows,
        estimated: !!d.debtCostBasisWarning,
    };
};

const buildTrades = (d) => {
    const disposals = Array.isArray(d.disposals) ? d.disposals : [];
    // Engine ≥ b531439 tags DeFi exits; they are not speculative trades.
    // Disposals with an unknown cost basis can't be called a win or a loss
    // (their P&L is a guess); they fall into "other".
    const trades = disposals.filter((x) => x?.category !== "defi" && !x?.costBasisUnknown);
    const count = isNum(d.tradeCount) ? Number(d.tradeCount) : null;
    // Real counts only: from the engine if it sends them, else counted from the
    // disposals list. No estimate from winRate. Breakeven is not reported: the
    // engine only lists disposals with non-zero P&L.
    const wins = isNum(d.winningTrades)
        ? Number(d.winningTrades)
        : disposals.length ? trades.filter((x) => Number(x.pnl) > 0).length : null;
    const losses = isNum(d.losingTrades)
        ? Number(d.losingTrades)
        : disposals.length ? trades.filter((x) => Number(x.pnl) < 0).length : null;
    const mostTraded = d.mostTradedAsset && d.mostTradedAsset !== "SOROBAN" ? d.mostTradedAsset : null;
    // tradeCount includes buys and zero-P&L fills; wins/losses only count sells
    // with a gain or loss. "Other" makes the three add up to the total.
    const other = count !== null && wins !== null && losses !== null
        ? Math.max(0, count - wins - losses)
        : null;
    return {
        count,
        defiMoves: isNum(d.defiMoveCount) ? Number(d.defiMoveCount) : null,
        wins,
        losses,
        other,
        firstDate: d.firstTradeDate || null,
        lastDate: d.lastTradeDate || null,
        mostTraded,
        activeDays: num(d.activeDays),
    };
};

// One-line warnings. Each item has a short form for the line and a longer
// explanation for the details view.
const buildWarnings = (d, labelFor, hiddenScam, debtShown) => {
    const items = [];
    const low = Array.isArray(d.lowLiquidityAssets) ? d.lowLiquidityAssets : [];
    if (low.length) {
        items.push({
            key: "lowLiquidity",
            short: `${low.length} ${plural(low.length, "asset")} ${plural(low.length, "has", "have")} low liquidity`,
            detail: "Not enough trading today to price these, so they are not counted in your portfolio value.",
            assets: low.map((a) => labelFor(a.asset, a.issuer)),
        });
    }
    const illiq = Array.isArray(d.illiquidPositions) ? d.illiquidPositions : [];
    if (illiq.length) {
        items.push({
            key: "illiquid",
            short: `${illiq.length} ${plural(illiq.length, "position")} hard to sell at this price`,
            detail: "Your holding is much larger than the token's daily trading volume, so the value shown may not be reachable.",
            assets: illiq.map((a) => labelFor(a.asset, a.issuer)),
        });
    }
    const autoKeys = d.autoCostBasis && typeof d.autoCostBasis === "object"
        ? Object.values(d.autoCostBasis)
        : [];
    const unknownDisposals = (Array.isArray(d.disposals) ? d.disposals : []).filter((x) => x?.costBasisUnknown);
    if (d.assetCostBasisEstimated || d.costBasisWarning || autoKeys.length) {
        const assets = [
            ...autoKeys.map((a) => labelFor(a.asset, a.issuer)),
            ...unknownDisposals.map((x) => x.label || x.asset),
        ].filter((v, i, arr) => v && arr.indexOf(v) === i);
        const n = Math.max(assets.length, 1);
        items.push({
            key: "costBasis",
            short: `cost basis estimated for ${n}`,
            detail: "Some holdings were acquired before this period or outside the DEX, so their purchase price is estimated.",
            assets,
        });
    }
    // Only meaningful while the debt card is on screen (totalDebt > 0); a fully
    // repaid loan can still carry the flag.
    if (d.debtCostBasisWarning && debtShown) {
        items.push({
            key: "debtCostBasis",
            short: "debt figures estimated",
            detail: "Some debt was opened before tracking began, so its cost is estimated.",
            assets: [],
        });
    }
    const scamTotal = Math.max(hiddenScam, isNum(d.scamCount) ? Number(d.scamCount) : 0);
    if (scamTotal > 0) {
        const scams = Array.isArray(d.possiblyScam) ? d.possiblyScam : [];
        items.push({
            key: "scam",
            short: `${scamTotal} possible scam ${plural(scamTotal, "token")} hidden`,
            detail: "These tokens are flagged as possible scams. They are hidden from your holdings and excluded from P&L.",
            assets: scams.map((a) => labelFor(a.asset, a.issuer)),
        });
    }
    if (!items.length) return null;
    const line = items.map((i) => i.short).join(" · ");
    return { line: line.charAt(0).toUpperCase() + line.slice(1), items };
};

export function buildPnlModel(data) {
    const d = data || {};
    const positions = Array.isArray(d.positions) ? d.positions : [];
    const labelFor = makeLabelLookup(positions);
    const scamKeys = new Set(
        (Array.isArray(d.possiblyScam) ? d.possiblyScam : []).map((s) => assetKey(s.asset, s.issuer)),
    );
    const holdings = buildHoldings(d, positions, scamKeys);
    const largest = d.largestPosition
        ? { ...d.largestPosition, label: labelFor(d.largestPosition.asset, d.largestPosition.issuer) }
        : null;
    const debt = buildDebt(d);
    return {
        hero: buildHero(d),
        holdings: { ...holdings, largest },
        debt,
        trades: buildTrades(d),
        warnings: buildWarnings(d, labelFor, holdings.hiddenScam, debt !== null),
    };
}
