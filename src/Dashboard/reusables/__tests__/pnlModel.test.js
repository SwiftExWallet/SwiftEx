import { buildPnlModel, fmtMoney, fmtPct, fmtAmount } from "../pnlModel";

// Shapes follow real /pnl responses (engine 75e5e27), trimmed to the fields used.
const DEFINDEX = "CCA2ZJP5BVRXYTQH4FAGHCAUMRYCXVC4CRYC2NXHWMR7TIVX36U7F5HR";
const BLEND = "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

const defiWallet = {
    rawCount: 3,
    collapsedCount: 3,
    totalPortfolioValue: 3827.5132512996306,
    totalCostBasis: 3823.882637952737,
    totalPnL: 3.6307558,
    totalRealized: 0.00014245,
    totalUnrealized: 3.6306133,
    totalDebt: 0,
    netPortfolioValue: 3827.5132512996306,
    winRate: null,
    tradeCount: 0,
    defiMoveCount: 3,
    assetCostBasisEstimated: true,
    autoCostBasis: { [`SOROBAN::${BLEND}`]: { asset: "SOROBAN", issuer: BLEND, price: 1.16 } },
    possiblyScam: [],
    scamCount: 0,
    lowLiquidityAssets: [],
    illiquidPositions: [],
    mostTradedAsset: "SOROBAN",
    largestPosition: { asset: "SOROBAN", issuer: DEFINDEX, remaining: 3508.56, currentValue: 3827.51 },
    positions: [
        { asset: "SOROBAN", issuer: BLEND, label: "Blend USDC (FixedV2)", category: "defi", remaining: 0, avgCost: 0, currentValue: null, unrealized: null },
        { asset: "SOROBAN", issuer: DEFINDEX, label: "DeFindex USDC Vault", category: "defi", remaining: 3508.5579, avgCost: 1.0898730203530849, currentValue: 3827.5132512996306, unrealized: 3.630613346894015, illiquidWarning: false },
    ],
    defiPositions: [
        { asset: "SOROBAN", issuer: BLEND, label: "Blend USDC (FixedV2)", shares: 0, currentValue: null, deposited: 0, withdrawn: 6823.882673, pnl: 0 },
        { asset: "SOROBAN", issuer: DEFINDEX, label: "DeFindex USDC Vault", shares: 3508.5579, currentPrice: 1.090907808265988, currentValue: 3827.51, costBasis: 3823.882637952737, deposited: 6823.882543, withdrawn: 3000.0000475, realized: 0.00014245, unrealized: 3.630613346894015, pnl: 3.6307558 },
    ],
    debtPositions: [],
    disposals: [
        { asset: "SOROBAN", issuer: BLEND, label: "Blend USDC (FixedV2)", category: "defi", pnl: 0 },
        { asset: "SOROBAN", issuer: DEFINDEX, label: "DeFindex USDC Vault", category: "defi", pnl: 0.00014 },
    ],
};

// Engine before b531439: no labels, categories, DeFi/debt/warning fields.
const olderEngine = {
    rawCount: 8,
    collapsedCount: 8,
    totalPnL: -12.5,
    totalRealized: -10,
    totalUnrealized: -2.5,
    winRate: 50,
    positions: [
        { asset: "XLM", issuer: null, remaining: 1000, avgCost: 0.13, currentValue: 127.5, unrealized: -2.5 },
        { asset: "AQUA", issuer: "GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA", remaining: 0, avgCost: 0.001 },
    ],
    disposals: [
        { asset: "AQUA", pnl: 4 },
        { asset: "XLM", pnl: -14 },
    ],
};

describe("buildPnlModel", () => {
    it("builds the hero, Earn holdings and closed DeFi from a DeFi-only response", () => {
        const m = buildPnlModel(defiWallet);
        expect(m.hero.valueLabel).toBe("Portfolio value");
        expect(m.hero.value).toBeCloseTo(3827.51, 2);
        expect(m.hero.pnlPct).toBeCloseTo(0.0949, 3);

        expect(m.holdings.open).toHaveLength(1);
        const vault = m.holdings.open[0];
        expect(vault).toMatchObject({ label: "DeFindex USDC Vault", isDefi: true });
        expect(vault.deposited).toBeCloseTo(6823.88, 2);
        expect(vault.withdrawn).toBeCloseTo(3000, 2);
        expect(vault.netDeposited).toBeCloseTo(3823.88, 2);
        expect(vault.pnl).toBeCloseTo(3.63, 2);
        expect(vault.vault.sharePrice).toBeCloseTo(1.0909, 4);
        expect(vault.vault.shares).toBeCloseTo(3508.56, 2);
        expect(vault.vault.costBasis).toBeCloseTo(3823.88, 2);
        expect(vault.vault.unrealized).toBeCloseTo(3.63, 2);

        expect(m.holdings.closedDefi).toEqual([
            expect.objectContaining({ label: "Blend USDC (FixedV2)", deposited: 0, pnl: 0 }),
        ]);
        expect(m.holdings.largest.label).toBe("DeFindex USDC Vault");
        expect(m.debt).toBeNull();
    });

    it("counts no trades and hides the SOROBAN placeholder as most-traded", () => {
        const m = buildPnlModel(defiWallet);
        expect(m.trades).toMatchObject({ count: 0, defiMoves: 3, wins: 0, losses: 0, other: 0, mostTraded: null });
    });

    it("makes trade counts add up: profitable + losing + other = total", () => {
        const m = buildPnlModel({
            tradeCount: 5,
            disposals: [
                { category: "trade", pnl: 2 },
                { category: "trade", pnl: -1 },
                { category: "trade", pnl: -3 },
                { category: "defi", pnl: 9 },
            ],
        });
        expect(m.trades).toMatchObject({ count: 5, wins: 1, losses: 2, other: 2 });
    });

    it("does not count unknown-cost-basis sells as wins or losses", () => {
        const m = buildPnlModel({
            tradeCount: 4,
            disposals: [
                { category: "trade", pnl: 2 },
                { category: "trade", pnl: 50, costBasisUnknown: true },
                { category: "trade", pnl: -1 },
            ],
        });
        expect(m.trades).toMatchObject({ count: 4, wins: 1, losses: 1, other: 2 });
    });

    it("emits a single cost-basis warning naming the estimated asset", () => {
        const m = buildPnlModel(defiWallet);
        expect(m.warnings.line).toBe("Cost basis estimated for 1");
        expect(m.warnings.items[0].assets).toEqual(["Blend USDC (FixedV2)"]);
    });

    it("degrades for an older engine: no value, no Earn, no debt, no warnings", () => {
        const m = buildPnlModel(olderEngine);
        expect(m.hero.value).toBeNull();
        expect(m.hero.pnlPct).toBeNull();
        expect(m.hero.totalPnL).toBe(-12.5);
        expect(m.holdings.open).toEqual([
            expect.objectContaining({ label: "XLM", isDefi: false, value: 127.5, pnl: -2.5 }),
        ]);
        expect(m.holdings.closedDefi).toEqual([]);
        expect(m.debt).toBeNull();
        expect(m.warnings).toBeNull();
        expect(m.trades).toMatchObject({ count: null, wins: 1, losses: 1 });
    });

    it("uses net portfolio value and builds the debt card when there is debt", () => {
        const m = buildPnlModel({
            ...defiWallet,
            totalDebt: 500,
            netPortfolioValue: 3327.51,
            debtPnL: -4.2,
            netPnL: -0.57,
            debtCostBasisWarning: true,
            debtPositions: [{ issuer: "pool:xlm:d", label: "Blend XLM debt (FixedV2)", owed: 500 }],
        });
        expect(m.hero.valueLabel).toBe("Net portfolio value");
        expect(m.hero.value).toBeCloseTo(3327.51, 2);
        expect(m.debt).toMatchObject({ totalDebt: 500, debtPnL: -4.2, netPnL: -0.57, estimated: true });
        expect(m.debt.rows[0].label).toBe("Blend XLM debt (FixedV2)");
        expect(m.warnings.line).toContain("debt figures estimated");
    });

    it("hides the debt card and its warning once the loan is repaid", () => {
        const m = buildPnlModel({
            ...defiWallet,
            totalDebt: 0,
            debtPnL: -17.19,
            debtCostBasisWarning: true,
            debtPositions: [{ label: "Blend EURC debt (FixedV2)", owed: null, realized: -17.19 }],
        });
        expect(m.debt).toBeNull();
        expect(m.warnings.line).toBe("Cost basis estimated for 1");
    });

    it("hides scam-flagged and dust holdings and says so", () => {
        const m = buildPnlModel({
            ...olderEngine,
            scamCount: 1,
            possiblyScam: [{ asset: "FAKE", issuer: "GFAKE" }],
            positions: [
                ...olderEngine.positions,
                { asset: "FAKE", issuer: "GFAKE", remaining: 10, currentValue: 999 },
                { asset: "EURC", issuer: "GEURC", remaining: 0.0001, currentValue: 0.0001 },
            ],
        });
        expect(m.holdings.open.map((r) => r.asset)).toEqual(["XLM"]);
        expect(m.holdings.hiddenScam).toBe(1);
        expect(m.holdings.hiddenDust).toBe(1);
        expect(m.warnings.line).toBe("1 possible scam token hidden");
    });

    it("handles a null response", () => {
        const m = buildPnlModel(null);
        expect(m.hero.value).toBeNull();
        expect(m.holdings.open).toEqual([]);
        expect(m.warnings).toBeNull();
    });
});

describe("formatters", () => {
    it("formats money to 2 decimals, keeps tiny values visible, never shows $0 for unknown", () => {
        expect(fmtMoney(3827.5133)).toBe("$3,827.51");
        expect(fmtMoney(-317.31, { sign: true })).toBe("-$317.31");
        expect(fmtMoney(3.63, { sign: true })).toBe("+$3.63");
        expect(fmtMoney(0.00014)).toBe("$0.00014");
        expect(fmtMoney(0.00000001)).toBe("$<0.0001");
        expect(fmtMoney(0, { sign: true })).toBe("$0.00");
        expect(fmtMoney(null)).toBe("—");
        expect(fmtMoney(undefined)).toBe("—");
    });

    it("formats percentages and token amounts", () => {
        expect(fmtPct(0.0949)).toBe("+0.09%");
        expect(fmtPct(-5.33)).toBe("-5.33%");
        expect(fmtPct(0.004)).toBe("+<0.01%");
        expect(fmtPct(null)).toBe("—");
        expect(fmtAmount(2200173.9118)).toBe("2,200,173.91");
        expect(fmtAmount(53.8732)).toBe("53.8732");
        expect(fmtAmount(0.19920001)).toBe("0.1992");
    });
});
