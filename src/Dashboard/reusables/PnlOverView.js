import React, { useEffect, useMemo, useRef, useState } from "react";
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    ActivityIndicator,
    Alert,
    Platform,
    LayoutAnimation,
    UIManager,
    ScrollView,
    Share,
    PanResponder,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import DateTimePicker from "@react-native-community/datetimepicker";
import Svg, {
    Circle,
    Text as SvgText,
    Defs,
    Stop,
    LinearGradient,
    Path,
    Line,
    Rect,
} from "react-native-svg";
import Icon from "../../icon";
import { FOLIO_BASE_ROUTE } from "../exchange/crypto-exchange-front-end-main/src/ExchangeConstants";
import apiHelper from "../exchange/crypto-exchange-front-end-main/src/apiHelper";
import {
    widthPercentageToDP as wp,
    heightPercentageToDP as hp,
} from "react-native-responsive-screen";
import { buildXlsxZip } from "../../utilities/PnlGenrate";
import PnlShareCard from "./PnlShareCard";
import { getPnlEmptyDisplay } from "./pnlEmptyState";
import { buildPnlModel, fmtMoney, fmtPct } from "./pnlModel";
import {
    HoldingsSection,
    DebtSection,
    WarningsLine,
    WarningsDetailView,
} from "./PnlSections";

if (
    Platform.OS === "android" &&
    UIManager.setLayoutAnimationEnabledExperimental
) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
}

const PNL_METHOD_KEY = "pnl_cost_method";
const PNL_METHODS = [
    ["fifo", "FIFO"],
    ["lifo", "LIFO"],
];
const methodParam = (method) => (method === "lifo" ? "&method=lifo" : "&method=fifo");

const getTheme = (activeTheme) => ({
    bg: activeTheme.cardBg,
    card: activeTheme.bg,
    border: activeTheme.inactiveTx,
    purple: activeTheme.buttonColor,
    mint: activeTheme.success,
    rose: activeTheme.fail,
    text: activeTheme.headingTx,
    dim: activeTheme.inactiveTx,
    warn: activeTheme.warn,
});

// Signed money: 2 decimals (more only for tiny values); unknown → "—".
const fmtUSD = (value) => fmtMoney(value, { sign: true });

// Whole numbers with thousands separators (no Intl dependency on Hermes).
const fmtCount = (n) =>
    n === null || n === undefined
        ? "—"
        : String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const shortDate = (value) => {
    if (!value) return "—";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "—";
    const day = String(d.getDate()).padStart(2, "0");
    const month = d.toLocaleString("en-US", { month: "short" });
    return `${day} ${month}`;
};

const formatDate = (d) =>
    `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;

const getRawRange = (timeline) => {
    const to = new Date();
    const from = new Date();
    switch (timeline) {
        case "1week":
            from.setDate(to.getDate() - 7);
            break;
        case "1month":
            from.setMonth(to.getMonth() - 1);
            break;
        case "3month":
            from.setMonth(to.getMonth() - 3);
            break;
        case "all":
            from.setFullYear(2014, 0, 1);
            from.setHours(0, 0, 0, 0);
            break;
        default:
            from.setDate(to.getDate() - 7);
    }
    return { from, to };
};

const TIMELINES = [
    { label: "1W", value: "1week" },
    { label: "1M", value: "1month" },
    { label: "3M", value: "3month" },
];

// Period shown in the exported report: "Last 1 Week" while the export range
// is still the selected preset, else the picked dates ("02 Dec 2026 to 09 Dec 2026").
const PRESET_PERIODS = { "1week": "Last 1 Week", "1month": "Last 1 Month", "3month": "Last 3 Months" };
const EXPORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (d) =>
    `${String(d.getDate()).padStart(2, "0")} ${EXPORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const exportPeriodLabel = (timeline, from, to) => {
    const preset = getRawRange(timeline);
    const sameDay = (a, b) => a?.toDateString() === b?.toDateString();
    if (PRESET_PERIODS[timeline] && sameDay(preset.from, from) && sameDay(preset.to, to))
        return PRESET_PERIODS[timeline];
    return `${longDate(from)} to ${longDate(to)}`;
};

const PNL_EMPTY_DISPLAY = getPnlEmptyDisplay();

const EmptyState = ({ styles, theme }) => (
    <View style={styles.emptyState}>
        <Icon name="bar-chart-outline" size={32} color={theme.dim} type="ionicon" />
        <Text style={styles.emptyStateText}>{PNL_EMPTY_DISPLAY.guidance}</Text>
    </View>
);

const EmptyListState = ({ styles, theme, message = "No data found" }) => (
    <View style={styles.emptyListState}>
        <Icon name="receipt-outline" size={22} color={theme.dim} type="ionicon" />
        <Text style={styles.emptyListText}>{message}</Text>
    </View>
);

const Sparkline = React.memo(
    ({
        data,
        rawPoints,
        width = 320,
        height = 120,
        color,
        dates = [],
        showDots = true,
        theme,
        // "value": portfolio value (holdings + realized), realized drawn dashed.
        // "realized": cumulative realized P&L (d671ff8), holdings drawn dashed.
        mode = "value",
    }) => {
        const [activeIdx, setActiveIdx] = useState(null);
        const layoutRef = useRef({ x: 0, width });
        const dataLenRef = useRef(data ? data.length : 0);

        if (!data || data.length < 2) return null;

        dataLenRef.current = data.length;

        const topPad = 14;
        const bottomPad = 22;
        const leftPad = 4;
        const rightPad = 54; // room for money labels like "-$1,146.31"
        const chartH = height - topPad - bottomPad;
        const chartW = width - leftPad - rightPad;

        const buildScale = (arr) => {
            const max = Math.max(...arr);
            const min = Math.min(...arr);
            const span = max - min || 1;
            const pad = span * 0.12;
            return { sMax: max + pad, sMin: min - pad };
        };

        const { sMax: hMax, sMin: hMin } = buildScale(data);

        const holdingsArr = rawPoints
            ? rawPoints.map((p) => Number(p.holdingsValue) || 0)
            : null;
        const realizedArr = rawPoints && mode === "value"
            ? rawPoints.map((p) => Number(p.realizedPnl) || 0)
            : null;

        const toX = (i, len) => leftPad + (i / (len - 1)) * chartW;
        const toY = (v, scMax, scMin) =>
            topPad + (1 - (v - scMin) / (scMax - scMin)) * chartH;

        const buildPath = (pts) => {
            let p = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
            for (let i = 0; i < pts.length - 1; i++) {
                const p0 = pts[Math.max(i - 1, 0)];
                const p1 = pts[i];
                const p2 = pts[i + 1];
                const p3 = pts[Math.min(i + 2, pts.length - 1)];
                const cp1x = p1.x + (p2.x - p0.x) / 6;
                const cp1y = p1.y + (p2.y - p0.y) / 6;
                const cp2x = p2.x - (p3.x - p1.x) / 6;
                const cp2y = p2.y - (p3.y - p1.y) / 6;
                p += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)} ${cp2x.toFixed(1)} ${cp2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
            }
            return p;
        };

        const primaryPts = data.map((v, i) => ({
            x: toX(i, data.length),
            y: toY(v, hMax, hMin),
            v,
        }));
        const linePath = buildPath(primaryPts);
        const areaPath = `${linePath} L ${toX(data.length - 1, data.length)} ${topPad + chartH} L ${leftPad} ${topPad + chartH} Z`;

        let holdingsPath = null;
        if (holdingsArr && holdingsArr.length >= 2) {
            const { sMax: hldMax, sMin: hldMin } = buildScale(holdingsArr);
            holdingsPath = buildPath(
                holdingsArr.map((v, i) => ({
                    x: toX(i, holdingsArr.length),
                    y: toY(v, hldMax, hldMin),
                })),
            );
        }

        let realizedPath = null;
        if (realizedArr && realizedArr.length >= 2) {
            const { sMax: rMax, sMin: rMin } = buildScale(realizedArr);
            realizedPath = buildPath(
                realizedArr.map((v, i) => ({
                    x: toX(i, realizedArr.length),
                    y: toY(v, rMax, rMin),
                })),
            );
        }

        const yLabels = [hMax, (hMax + hMin) / 2, hMin].map((v) => ({
            y: toY(v, hMax, hMin),
            label: fmtMoney(v),
        }));

        const tickIndexes =
            dates.length >= 3
                ? [0, Math.floor((dates.length - 1) / 2), dates.length - 1]
                : dates.length === 2
                    ? [0, 1]
                    : [];

        const isLarge = data.length > 12;
        const peakIdx = data.indexOf(Math.max(...data));
        const troughIdx = data.indexOf(Math.min(...data));
        const specialIdx = new Set([0, data.length - 1, peakIdx, troughIdx]);
        const dotPoints = isLarge
            ? primaryPts.filter((_, i) => specialIdx.has(i))
            : primaryPts;

        const activePt = activeIdx !== null ? primaryPts[activeIdx] : null;
        const activeDate = activeIdx !== null ? dates[activeIdx] : null;
        const activeTotal = activeIdx !== null ? data[activeIdx] : null;
        const activeReal =
            activeIdx !== null && realizedArr ? realizedArr[activeIdx] : null;
        const activeHold =
            activeIdx !== null && mode === "realized" && holdingsArr
                ? holdingsArr[activeIdx]
                : null;

        const tooltipW = 124;
        const tooltipH = activeReal !== null || activeHold !== null ? 58 : 36;
        const tooltipX = activePt
            ? Math.min(
                Math.max(activePt.x - tooltipW / 2, leftPad),
                leftPad + chartW - tooltipW,
            )
            : 0;
        const tooltipY = activePt ? Math.max(activePt.y - tooltipH - 8, topPad) : 0;

        const getIdx = (pageX) => {
            const viewX = layoutRef.current.x;
            const cw = layoutRef.current.width - leftPad - rightPad;
            const relX = pageX - viewX - leftPad;
            const len = dataLenRef.current;
            const ratio = Math.min(1, Math.max(0, relX / cw));
            return Math.round(ratio * (len - 1));
        };

        const timerRef = useRef(null);
        const panResponder = useRef(
            PanResponder.create({
                onStartShouldSetPanResponder: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderGrant: (e) => {
                    if (timerRef.current) clearTimeout(timerRef.current);
                    setActiveIdx(getIdx(e.nativeEvent.pageX));
                },
                onPanResponderMove: (e) => {
                    setActiveIdx(getIdx(e.nativeEvent.pageX));
                },
                onPanResponderRelease: () => {
                    timerRef.current = setTimeout(() => setActiveIdx(null), 2000);
                },
                onPanResponderTerminate: () => setActiveIdx(null),
            }),
        ).current;

        const purpleColor = theme?.purple || "#7F77DD";
        const mintColor = theme?.mint || "#4ECDC4";

        return (
            <View
                style={{ width, height: height + 5 }}
                onLayout={(e) => {
                    e.target.measure((_x, _y, w, _h, pageX) => {
                        layoutRef.current = { x: pageX, width: w };
                    });
                }}
                {...panResponder.panHandlers}
            >
                <Svg width={width} height={height}>
                    <Defs>
                        <LinearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                            <Stop offset="0%" stopColor={color} stopOpacity="0.28" />
                            <Stop offset="65%" stopColor={color} stopOpacity="0.06" />
                            <Stop offset="100%" stopColor={color} stopOpacity="0" />
                        </LinearGradient>
                    </Defs>

                    {[0, 0.5, 1].map((v, i) => (
                        <Line
                            key={i}
                            x1={leftPad}
                            y1={topPad + v * chartH}
                            x2={leftPad + chartW}
                            y2={topPad + v * chartH}
                            stroke="#FFFFFF"
                            strokeWidth={0.4}
                            opacity={0.08}
                        />
                    ))}

                    {hMin < 0 && (
                        <Line
                            x1={leftPad}
                            y1={toY(0, hMax, hMin)}
                            x2={leftPad + chartW}
                            y2={toY(0, hMax, hMin)}
                            stroke="#FFFFFF"
                            strokeWidth={0.7}
                            strokeDasharray="3 5"
                            opacity={0.2}
                        />
                    )}

                    <Path d={areaPath} fill="url(#sparkGrad)" />

                    {holdingsPath && (
                        <Path
                            d={holdingsPath}
                            fill="none"
                            stroke={mintColor}
                            strokeWidth={1.3}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeDasharray="5 4"
                            opacity={0.55}
                        />
                    )}
                    {realizedPath && (
                        <Path
                            d={realizedPath}
                            fill="none"
                            stroke={purpleColor}
                            strokeWidth={1.3}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeDasharray="2 4"
                            opacity={0.55}
                        />
                    )}

                    <Path
                        d={linePath}
                        fill="none"
                        stroke={color}
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />

                    {showDots &&
                        dotPoints.map((pt, i) => (
                            <Circle
                                key={i}
                                cx={pt.x}
                                cy={pt.y}
                                r={pt === primaryPts[primaryPts.length - 1] ? 3.5 : 2.5}
                                fill={color}
                                stroke="#101116"
                                strokeWidth={1.2}
                            />
                        ))}

                    {yLabels.map((yl, i) => (
                        <SvgText
                            key={i}
                            x={leftPad + chartW + 5}
                            y={yl.y + 3.5}
                            fill="#8D8E99"
                            fontSize="7.5"
                            fontWeight="600"
                        >
                            {yl.label}
                        </SvgText>
                    ))}

                    {activePt && (
                        <>
                            <Line
                                x1={activePt.x}
                                y1={topPad}
                                x2={activePt.x}
                                y2={topPad + chartH}
                                stroke={color}
                                strokeWidth={1}
                                strokeDasharray="3 4"
                                opacity={0.55}
                            />
                            <Circle
                                cx={activePt.x}
                                cy={activePt.y}
                                r={5.5}
                                fill={color}
                                stroke="#101116"
                                strokeWidth={2}
                            />
                            <Rect
                                x={tooltipX}
                                y={tooltipY}
                                width={tooltipW}
                                height={tooltipH}
                                rx={7}
                                fill="#14151F"
                                opacity={0.93}
                            />
                            <SvgText
                                x={tooltipX + 9}
                                y={tooltipY + 13}
                                fill="#8D8E99"
                                fontSize="8"
                                fontWeight="700"
                            >
                                {shortDate(activeDate)}
                            </SvgText>
                            <SvgText
                                x={tooltipX + 9}
                                y={tooltipY + 27}
                                fill={color}
                                fontSize="10"
                                fontWeight="900"
                            >{mode === "realized"
                                ? `P&L: ${fmtMoney(activeTotal, { sign: true })}`
                                : `Total: ${fmtMoney(activeTotal)}`}</SvgText>
                            {activeReal !== null && (
                                <SvgText
                                    x={tooltipX + 9}
                                    y={tooltipY + 43}
                                    fill={purpleColor}
                                    fontSize="9"
                                    fontWeight="700"
                                >
                                    {`PnL: ${fmtMoney(activeReal, { sign: true })}`}
                                </SvgText>
                            )}
                            {activeHold !== null && (
                                <SvgText
                                    x={tooltipX + 9}
                                    y={tooltipY + 43}
                                    fill={mintColor}
                                    fontSize="9"
                                    fontWeight="700"
                                >
                                    {`Holdings: ${fmtMoney(activeHold)}`}
                                </SvgText>
                            )}
                            {holdingsArr && (
                                <Circle
                                    cx={activePt.x}
                                    cy={toY(
                                        holdingsArr[activeIdx],
                                        buildScale(holdingsArr).sMax,
                                        buildScale(holdingsArr).sMin,
                                    )}
                                    r={3.5}
                                    fill={mintColor}
                                    stroke="#101116"
                                    strokeWidth={1.2}
                                    opacity={0.8}
                                />
                            )}
                        </>
                    )}
                </Svg>

                <View
                    style={[
                        chartStyles.xLabels,
                        { paddingLeft: leftPad, paddingRight: rightPad },
                    ]}
                >
                    {tickIndexes.map((idx) => (
                        <Text key={idx} style={chartStyles.xLabel}>
                            {shortDate(dates[idx])}
                        </Text>
                    ))}
                </View>
            </View>
        );
    },
);

const chartStyles = StyleSheet.create({
    xLabels: {
        flexDirection: "row",
        justifyContent: "space-between",
        marginTop: -3,
    },
    xLabel: { color: "#8D8E99", fontSize: 9 },
});

const MetricCard = ({
    theme,
    label,
    value,
    color,
    styles,
    large = false,
    borderColor,
}) => (
    <View
        style={[
            styles.metricCard,
            large && styles.metricCardLarge,
            { borderColor: borderColor || theme.border },
        ]}
    >
        <Text style={styles.metricCardLabel}>{label}</Text>
        <Text
            numberOfLines={1}
            style={[
                styles.metricCardValue,
                large && styles.metricCardValueLarge,
                color && { color },
            ]}
        >
            {value}
        </Text>
    </View>
);

const StatCell = ({ value, label, styles, color }) => (
    <View style={styles.statCell}>
        <Text style={[styles.statValue, color && { color }]}>{value}</Text>
        <Text style={styles.statLabel}>{label}</Text>
    </View>
);

const AnalyticsRow = ({
    title,
    summary,
    icon,
    iconColor,
    expanded,
    onPress,
    styles,
    theme,
}) => (
    <TouchableOpacity
        activeOpacity={0.8}
        onPress={onPress}
        style={[styles.analyticsRow, expanded && styles.analyticsRowExpanded]}
    >
        <View
            style={[
                styles.analyticsIcon,
                { backgroundColor: `${iconColor || theme.purple}20` },
            ]}
        >
            <Icon
                name={icon}
                size={18}
                color={iconColor || theme.purple}
                type="ionicon"
            />
        </View>
        <View style={styles.analyticsCopy}>
            <Text style={styles.analyticsTitle}>{title}</Text>
            <Text style={styles.analyticsSummary} numberOfLines={1}>
                {summary}
            </Text>
        </View>
        <Icon
            name={expanded ? "chevron-up" : "chevron-forward"}
            size={20}
            color={theme.text}
            type="ionicon"
        />
    </TouchableOpacity>
);

const DetailLine = ({ label, value, styles, color }) => (
    <View style={styles.detailLine}>
        <Text style={styles.detailLineLabel}>{label}</Text>
        <Text style={[styles.detailLineValue, color && { color }]}>{value}</Text>
    </View>
);

// Name shown for a position / trade / disposal. The engine sends a human
// `label` (e.g. "Blend USDC (FixedV2)"); older responses only have `asset`.
const displayName = (row) => row?.label || row?.asset;

// Pair text for a trade row. DeFi moves are not USDC pairs, so they show the
// label alone; trades keep the "<asset>/USDC" form (SWAPs use `gotLabel`).
const tradePairText = (row) => {
    if (row?.label && row?.category === "defi") return row.label;
    const name = displayName(row) || "—";
    return `${name}/${row?.gotLabel || "USDC"}`;
};

// Blend/DeFindex deposits and withdrawals are reported apart from trade USDC
// flow. Older responses have none of these fields; nothing extra renders then.
const hasDefiFlow = (data) =>
    data?.defiUsdcDeposited != null ||
    data?.defiUsdcWithdrawn != null ||
    data?.netDefiFlow != null;

const DefiFlowCards = ({ data, theme, styles }) => (
    <View style={styles.metricCardsRow}>
        <MetricCard
            theme={theme}
            label="IN"
            value={fmtMoney(data.defiUsdcDeposited)}
            styles={styles}
        />
        <MetricCard
            theme={theme}
            label="OUT"
            value={fmtMoney(data.defiUsdcWithdrawn)}
            styles={styles}
        />
        {/* netDefiFlow = withdrawn − deposited: positive means more came out. A
            flow is not a gain, so it is shown unsigned with a direction label. */}
        <MetricCard
            theme={theme}
            label={Number(data.netDefiFlow) > 0 ? "NET OUT" : "NET IN"}
            value={
                data.netDefiFlow == null ? "—" : fmtMoney(Math.abs(Number(data.netDefiFlow)))
            }
            styles={styles}
        />
    </View>
);

// winRate is null when the window has no speculative trades (DeFi moves only).
const fmtWinRate = (winRate) =>
    winRate == null ? "—" : `${Math.round(winRate)}%`;

const WinRateRing = ({ winRate, theme, size = 112 }) => {
    const r = 41;
    const circ = 2 * Math.PI * r;
    const rate = Math.min(100, Math.max(0, winRate || 0));
    return (
        <Svg width={size} height={size}>
            <Circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke={theme.border}
                strokeWidth="8"
                fill="none"
            />
            <Circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke={theme.purple}
                strokeWidth="8"
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${(rate / 100) * circ} ${(1 - rate / 100) * circ}`}
                strokeDashoffset={circ / 4}
            />
            <SvgText
                x={size / 2}
                y={size / 2 + 2}
                textAnchor="middle"
                fill={theme.text}
                fontSize="22"
                fontWeight="800"
            >
                {winRate == null ? "—" : Math.round(rate) + "%"}
            </SvgText>
            <SvgText
                x={size / 2}
                y={size / 2 + 16}
                textAnchor="middle"
                fill={theme.dim}
                fontSize="9"
                fontWeight="700"
            >
                Win Rate
            </SvgText>
        </Svg>
    );
};

const TradeDetailView = ({
    styles,
    theme,
    data,
    winRate,
    totalTrades,
    winningTrades,
    losingTrades,
    otherTrades,
    tradeBreakdown,
    lastFiveTrades,
    hasData,
}) => (
    <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.detailScroll}
        showsVerticalScrollIndicator={false}
    >
        {!hasData ? (
            <EmptyState styles={styles} theme={theme} />
        ) : (
            <>
                <View style={styles.detailHeroRow}>
                    <View style={styles.detailRing}>
                        <WinRateRing winRate={winRate} theme={theme} />
                    </View>
                    <View style={styles.detailBestWorst}>
                        <View style={styles.bestWorstCard}>
                            <Text style={styles.bwLabel}>
                                BEST TRADE{" "}
                                {displayName(data.bestTrade) ? `(${displayName(data.bestTrade)})` : ""}
                            </Text>
                            <Text style={[styles.bwValue, { color: theme.mint }]}>
                                {data.bestTrade?.pnl != null
                                    ? fmtUSD(data.bestTrade.pnl)
                                    : "—"}
                            </Text>
                        </View>
                        <View style={styles.bestWorstCard}>
                            <Text style={styles.bwLabel}>
                                WORST TRADE{" "}
                                {displayName(data.worstTrade) ? `(${displayName(data.worstTrade)})` : ""}
                            </Text>
                            <Text style={[styles.bwValue, { color: theme.rose }]}>
                                {data.worstTrade?.pnl != null
                                    ? fmtUSD(data.worstTrade.pnl)
                                    : "—"}
                            </Text>
                        </View>
                    </View>
                </View>

                <View style={styles.statsRow}>
                    <StatCell
                        value={totalTrades ? fmtCount(totalTrades) : "—"}
                        label="Total Trades"
                        styles={styles}
                    />
                    {winningTrades !== null && (
                        <StatCell
                            value={winningTrades}
                            label="Profitable sells"
                            color={theme.mint}
                            styles={styles}
                        />
                    )}
                    {losingTrades !== null && (
                        <StatCell
                            value={losingTrades}
                            label="Losing sells"
                            color={theme.rose}
                            styles={styles}
                        />
                    )}
                    {otherTrades !== null && otherTrades !== undefined && (
                        <StatCell value={otherTrades} label="Buys & other" styles={styles} />
                    )}
                </View>

                <View style={styles.detailListCard}>
                    <Text style={styles.detailSectionLabel}>TRADE BREAKDOWN</Text>
                    {tradeBreakdown.length === 0 ? (
                        <EmptyListState
                            styles={styles}
                            theme={theme}
                            message="No breakdown data"
                        />
                    ) : (
                        <>
                            <View style={styles.tableHeader}>
                                <Text
                                    style={[
                                        styles.tableHeaderCell,
                                        { flex: 2, textAlign: "left" },
                                    ]}
                                >
                                    Pair
                                </Text>
                                <Text style={styles.tableHeaderCell}>Trades</Text>
                                <Text style={styles.tableHeaderCell}>P&L</Text>
                                <Text style={styles.tableHeaderCell}>Win%</Text>
                            </View>
                            {tradeBreakdown.map((row, i) => (
                                <View key={i} style={styles.tableRow}>
                                    <Text
                                        style={[
                                            styles.tableCell,
                                            {
                                                flex: 2,
                                                textAlign: "left",
                                                color: theme.text,
                                                fontWeight: "700",
                                            },
                                        ]}
                                    >
                                        {row.pair}
                                    </Text>
                                    <Text style={styles.tableCell}>{row.count}</Text>
                                    <Text
                                        style={[
                                            styles.tableCell,
                                            {
                                                color: Number(row.pnl) >= 0 ? theme.mint : theme.rose,
                                                fontWeight: "800",
                                            },
                                        ]}
                                    >
                                        {fmtUSD(row.pnl, 4)}
                                    </Text>
                                    <Text style={styles.tableCell}>
                                        {row.winPct != null ? `${row.winPct}%` : "—"}
                                    </Text>
                                </View>
                            ))}
                        </>
                    )}
                </View>

                <View style={styles.detailListCard}>
                    <Text style={styles.detailSectionLabel}>LAST 5 TRADES</Text>
                    {lastFiveTrades.length === 0 ? (
                        <EmptyListState
                            styles={styles}
                            theme={theme}
                            message="No recent trades"
                        />
                    ) : (
                        lastFiveTrades.map((trade, i) => {
                            const pnl = Number(trade.pnl) || 0;
                            return (
                                <View key={i} style={styles.tradeHistoryRow}>
                                    <View
                                        style={[
                                            styles.sideBadge,
                                            {
                                                backgroundColor:
                                                    pnl >= 0 ? `${theme.mint}18` : `${theme.rose}18`,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.sideBadgeText,
                                                { color: pnl >= 0 ? theme.mint : theme.rose },
                                            ]}
                                        >
                                            {trade.side || "Sell"}
                                        </Text>
                                    </View>
                                    <Text
                                        style={[
                                            styles.tableCell,
                                            { flex: 2, textAlign: "left", color: theme.text },
                                        ]}
                                    >
                                        {tradePairText(trade)}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.tableCell,
                                            {
                                                color: pnl >= 0 ? theme.mint : theme.rose,
                                                fontWeight: "800",
                                            },
                                        ]}
                                    >
                                        {fmtUSD(pnl, 4)}
                                    </Text>
                                    <Text style={styles.tableCell}>
                                        {trade.date
                                            ? new Date(trade.date).toLocaleDateString("en-US", {
                                                day: "2-digit",
                                                month: "short",
                                            })
                                            : "—"}
                                    </Text>
                                </View>
                            );
                        })
                    )}
                </View>
            </>
        )}
    </ScrollView>
);

const CostBasisDetailView = ({ styles, theme, onClose }) => (
    <View style={styles.infoModalBody}>
        <View style={styles.infoIcon}>
            <Icon
                name="information-circle-outline"
                size={30}
                color={theme.purple}
                type="ionicon"
            />
        </View>
        <Text style={styles.infoTitle}>About Auto Cost Basis</Text>
        <Text style={styles.infoText}>
            Auto Cost Basis is applied when your wallet or trade history doesn't
            contain enough information to calculate the exact cost basis.
        </Text>
        <Text style={styles.infoText}>This may happen when:</Text>
        <Text style={styles.bullet}>
            • Trades are imported from external sources
        </Text>
        <Text style={styles.bullet}>• Some historical data is missing</Text>
        <Text style={styles.bullet}>• Assets were received outside the DEX</Text>
        <TouchableOpacity
            style={styles.sheetBtn}
            activeOpacity={0.8}
            onPress={onClose}
        >
            <Text style={styles.sheetBtnText}>Got it</Text>
        </TouchableOpacity>
    </View>
);

const PnlOverView = ({
    refresh = false,
    stellarKey,
    activeTheme,
    onSummaryUpdate,
}) => {
    const theme = useMemo(() => getTheme(activeTheme), [activeTheme]);
    const styles = useMemo(() => createStyles(theme), [theme]);

    const [selectedTimeline, setSelectedTimeline] = useState("1week");
    const [pnlInfo, setPnlInfo] = useState(null);
    const [loading, setLoading] = useState(false);
    const [expandedSection, setExpandedSection] = useState(null);
    const [detailType, setDetailType] = useState(null);
    const [bottomSheet, setBottomSheet] = useState(null);
    const [isDownloading, setIsDownloading] = useState(false);
    const [hideTotalPnL, setHideTotalPnL] = useState(false);
    const [heroChartWidth, setHeroChartWidth] = useState(300);
    const [chartMode, setChartMode] = useState("value");
    const [fromDate, setFromDate] = useState(() => getRawRange("1week").from);
    const [toDate, setToDate] = useState(() => getRawRange("1week").to);
    const [showFromPicker, setShowFromPicker] = useState(false);
    const [showToPicker, setShowToPicker] = useState(false);
    const [costMethod, setCostMethod] = useState(null);
    const fetchSeq = useRef(0);

    const pnlCardRef = useRef();
    const isPanelOpen = bottomSheet === "share" || bottomSheet === "export";

    const hasData =
        pnlInfo !== null &&
        (pnlInfo.rawCount > 0 ||
            pnlInfo.collapsedCount > 0 ||
            (Array.isArray(pnlInfo.defiPositions) && pnlInfo.defiPositions.length > 0));

    useEffect(() => {
        const { from, to } = getRawRange(selectedTimeline);
        setFromDate(from);
        setToDate(to);
    }, [selectedTimeline]);

    useEffect(() => {
        AsyncStorage.getItem(PNL_METHOD_KEY)
            .then((v) => setCostMethod(v === "lifo" ? "lifo" : "fifo"))
            .catch(() => setCostMethod("fifo"));
    }, []);

    const changeCostMethod = (method) => {
        if (method === costMethod) return;
        setCostMethod(method);
        AsyncStorage.setItem(PNL_METHOD_KEY, method).catch(() => {});
    };

    useEffect(() => {
        if (costMethod) fetchPnl();
    }, [refresh, selectedTimeline, stellarKey, costMethod]);

    const fetchPnl = async () => {
        if (!stellarKey) return;
        const seq = ++fetchSeq.current;
        setLoading(true);
        const { from, to } = getRawRange(selectedTimeline);
        const url = `${FOLIO_BASE_ROUTE}/pnl?address=${stellarKey}&from=${formatDate(from)}&to=${formatDate(to)}&nocache=true&summary=false${methodParam(costMethod)}`;
        try {
            const res = await apiHelper.get(url);
            if (seq !== fetchSeq.current) return;
            if (res?.success && res?.data) {
                setPnlInfo(res.data);
                onSummaryUpdate?.(res.data);
            } else {
                setPnlInfo(null);
            }
        } catch (e) {
            if (seq !== fetchSeq.current) return;
            console.error("PnlOverView fetch error:", e);
            setPnlInfo(null);
        } finally {
            if (seq === fetchSeq.current) setLoading(false);
        }
    };

    const handleDownload = async () => {
        if (!stellarKey) return;
        setIsDownloading(true);
        try {
            const from = formatDate(fromDate);
            const to = formatDate(toDate);
            const res = await apiHelper.get(
                `${FOLIO_BASE_ROUTE}/pnl?address=${stellarKey}&from=${from}&to=${to}&nocache=true&summary=false&excel=true${methodParam(costMethod)}`,
            );
            if (res?.success && res?.data) {
                await buildXlsxZip(res.data, exportPeriodLabel(selectedTimeline, fromDate, toDate), stellarKey);
            } else {
                Alert.alert("No Data", "No records for this range.");
            }
        } catch (e) {
            console.error("Download error:", e);
        } finally {
            setIsDownloading(false);
            setBottomSheet(null);
        }
    };

    const data = pnlInfo || {};
    const model = useMemo(() => buildPnlModel(pnlInfo), [pnlInfo]);
    const { hero } = model;
    // null = no speculative trades in the window → "—". A missing field (older
    // engine) keeps the previous 0% behaviour.
    const winRate =
        hasData && data.winRate !== null ? Number(data.winRate || 0) : null;
    const pnlColor = (hero.totalPnL ?? 0) >= 0 ? theme.mint : theme.rose;

    // tradeCount = speculative trades only (DeFi moves are in defiMoveCount).
    // Older responses lack it and fall back to the raw/collapsed row counts.
    const totalTrades = hasData
        ? data.tradeCount != null
            ? Number(data.tradeCount)
            : Number(data.rawCount || data.collapsedCount || 0)
        : null;
    const defiMoveCount = hasData ? Number(data.defiMoveCount || 0) : 0;
    // Show the trade section when there were speculative trades, or when an
    // older engine (no tradeCount) reported any activity at all.
    const hasTrades = hasData && (totalTrades ?? 0) > 0;
    const activitySummary = [
        hasTrades ? `${fmtCount(totalTrades)} ${totalTrades === 1 ? "trade" : "trades"}` : "No trades",
        defiMoveCount > 0 ? `${defiMoveCount} DeFi ${defiMoveCount === 1 ? "move" : "moves"}` : null,
        // Active days only when there is room (no win rate in front of it).
        !hasTrades && data.activeDays
            ? `${data.activeDays} active ${data.activeDays === 1 ? "day" : "days"}`
            : null,
    ]
        .filter(Boolean)
        .join(" · ");

    // usdcSpent / netUSDCFlow are trade-only. A DeFi-only wallet (no trade USDC
    // flow) summarises its DeFi movement instead of showing "$0.00 spent".
    const hasTradeFlow =
        Number(data.usdcSpent || 0) !== 0 || Number(data.usdcReceived || 0) !== 0;
    const metricsSummary =
        !hasTradeFlow && hasDefiFlow(data)
            ? `DeFi in ${fmtMoney(data.defiUsdcDeposited)} · out ${fmtMoney(data.defiUsdcWithdrawn)}`
            : `${fmtMoney(data.usdcSpent)} spent · ${fmtUSD(data.netUSDCFlow)} net flow`;
    // Real counts only (engine field or counted from disposals); never estimated.
    const winningTrades = hasData ? model.trades.wins : null;
    const losingTrades = hasData ? model.trades.losses : null;

    const { chartData, chartRealized, chartDates, chartRawPoints } = useMemo(() => {
        const pts = data?.chart?.points;
        if (Array.isArray(pts) && pts.length >= 2) {
            const step = Math.max(1, Math.floor(pts.length / 60));
            const sampled = pts.filter(
                (_, i) => i % step === 0 || i === pts.length - 1,
            );
            return {
                chartData: sampled.map(
                    (p) => Number(p.holdingsValue) + Number(p.realizedPnl),
                ),
                chartRealized: sampled.map((p) => Number(p.realizedPnl) || 0),
                chartDates: sampled.map((p) => p.date),
                chartRawPoints: sampled,
            };
        }
        return { chartData: null, chartRealized: null, chartDates: [], chartRawPoints: null };
    }, [data?.chart?.points]);
    // Realized P&L view only when the series actually moves (a DeFi-only wallet
    // has ~0 realized all period, so that view would be a flat line).
    const hasRealizedSeries =
        !!chartRealized &&
        Math.max(...chartRealized) - Math.min(...chartRealized) >= 0.01;
    const shownChartMode = hasRealizedSeries ? chartMode : "value";
    const shownChart = shownChartMode === "realized" ? chartRealized : chartData;
    const chartColor =
        shownChartMode === "realized"
            ? chartRealized[chartRealized.length - 1] < 0 ? theme.rose : theme.mint
            : pnlColor;

    const tradeBreakdown = useMemo(() => {
        if (!hasData) return [];
        if (Array.isArray(data.tradeBreakdown) && data.tradeBreakdown.length)
            return data.tradeBreakdown;
        if (Array.isArray(data.disposals) && data.disposals.length) {
            const assetMap = {};
            // Trades only: DeFi exits are not part of the win rate either.
            data.disposals.filter((d) => d?.category !== "defi").forEach((d) => {
                const key = tradePairText(d);
                if (!assetMap[key]) assetMap[key] = { pnl: 0, count: 0, wins: 0 };
                assetMap[key].pnl += Number(d.pnl) || 0;
                assetMap[key].count += 1;
                if ((Number(d.pnl) || 0) > 0) assetMap[key].wins += 1;
            });
            return Object.entries(assetMap)
                .sort((a, b) => Math.abs(b[1].pnl) - Math.abs(a[1].pnl))
                .slice(0, 4)
                .map(([pair, val]) => ({
                    pair,
                    count: val.count,
                    pnl: val.pnl,
                    winPct:
                        val.count > 0 ? Math.round((val.wins / val.count) * 100) : null,
                }));
        }
        return [];
    }, [data.tradeBreakdown, data.disposals, hasData]);

    const lastFiveTrades = useMemo(() => {
        if (!hasData || !Array.isArray(data.disposals) || !data.disposals.length)
            return [];
        return [...data.disposals]
            .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
            .slice(0, 5)
            .map((d) => ({ ...d, side: d.category === "defi" ? "Exit" : "Sell" }));
    }, [data.disposals, hasData]);

    const toggleSection = (section) => {
        try {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        } catch (_) { }
        setExpandedSection((cur) => (cur === section ? null : section));
    };

    const openDetail = (type) => setDetailType(type);
    const closeDetail = () => setDetailType(null);

    const detailTitle =
        {
            trade: "Trade Performance",
            warnings: "Data Notes",
            costBasis: "About Auto Cost Basis",
        }[detailType] || "";

    if (detailType !== null) {
        return (
            <View style={[styles.container, { backgroundColor: theme.bg }]}>
                <View style={styles.detailHeader}>
                    <TouchableOpacity
                        style={styles.backButton}
                        activeOpacity={0.8}
                        onPress={closeDetail}
                    >
                        <Icon
                            name="arrow-back"
                            size={20}
                            color={theme.text}
                            type="ionicon"
                        />
                    </TouchableOpacity>
                    <Text style={styles.detailTitle}>{detailTitle}</Text>
                    <View style={{ width: 36 }} />
                </View>

                {detailType === "trade" && (
                    <TradeDetailView
                        styles={styles}
                        theme={theme}
                        data={data}
                        hasData={hasData}
                        winRate={winRate}
                        totalTrades={totalTrades}
                        winningTrades={winningTrades}
                        losingTrades={losingTrades}
                        otherTrades={hasData ? fmtCount(model.trades.other) : null}
                        tradeBreakdown={tradeBreakdown}
                        lastFiveTrades={lastFiveTrades}
                    />
                )}
                {detailType === "warnings" && (
                    <WarningsDetailView
                        styles={styles}
                        theme={theme}
                        data={data}
                        warnings={model.warnings}
                        onCostBasis={() => openDetail("costBasis")}
                    />
                )}
                {detailType === "costBasis" && (
                    <CostBasisDetailView
                        styles={styles}
                        theme={theme}
                        onClose={closeDetail}
                    />
                )}
            </View>
        );
    }

    const periodLabel =
        (TIMELINES.find((t) => t.value === selectedTimeline) || {}).label || "";
    const signTone = (v) =>
        v === null || v === undefined || Number(v) === 0
            ? theme.dim
            : Number(v) > 0 ? theme.mint : theme.rose;
    const showCashFlow = hasTradeFlow || hasDefiFlow(data);

    const periodChips = (
        <View style={styles.chipRow}>
            {TIMELINES.map((item) => {
                const active = selectedTimeline === item.value;
                return (
                    <TouchableOpacity
                        key={item.value}
                        activeOpacity={0.8}
                        onPress={() => setSelectedTimeline(item.value)}
                        style={[styles.chip, active && styles.chipActive]}
                    >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {item.label}
                        </Text>
                    </TouchableOpacity>
                );
            })}
        </View>
    );

    return (
        <View
            style={[
                styles.container,
                { backgroundColor: theme.bg, paddingVertical: 6 },
            ]}
        >
            {!isPanelOpen && (
                <>
                    <View style={styles.sectionHeader}>
                        <View style={styles.titleWrap}>
                            <Text style={styles.secTitle}>P&L Overview</Text>
                            <Text style={styles.freshnessTag}>Freshness: ~15 mins</Text>
                        </View>
                        <TouchableOpacity
                            style={styles.secondaryAction}
                            activeOpacity={0.8}
                            onPress={() => setBottomSheet("export")}
                        >
                            <Icon
                                name="arrow-down-circle-outline"
                                size={19}
                                color={theme.purple}
                                type="ionicon"
                            />
                            <Text style={styles.secondaryActionText}>Detailed P&L</Text>
                        </TouchableOpacity>
                    </View>

                    <View style={styles.methodRow}>
                        <Text style={styles.methodLabel}>Cost basis</Text>
                        <View style={styles.methodToggle}>
                            {PNL_METHODS.map(([method, label]) => {
                                const active = (costMethod ?? "fifo") === method;
                                return (
                                    <TouchableOpacity
                                        key={method}
                                        activeOpacity={0.8}
                                        disabled={loading}
                                        onPress={() => changeCostMethod(method)}
                                        style={[styles.methodBtn, active && styles.methodBtnActive]}
                                    >
                                        <Text style={[styles.methodText, active && styles.methodTextActive]}>
                                            {label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>

                    <View
                        style={styles.heroCard}
                        onLayout={(e) => setHeroChartWidth(e.nativeEvent.layout.width - 26)}
                    >
                        {loading ? (
                            <View style={styles.loadingWrap}>
                                <ActivityIndicator color={theme.purple} size="small" />
                                <Text style={styles.loadingText}>Loading P&L data…</Text>
                            </View>
                        ) : !hasData ? (
                            <>
                                <View style={styles.emptyHero}>
                                    <Icon
                                        name="bar-chart-outline"
                                        size={30}
                                        color={theme.dim}
                                        type="ionicon"
                                    />
                                    <Text style={styles.emptyHeroTitle}>
                                        No P&L activity in this period
                                    </Text>
                                    <Text style={styles.emptyHeroSub}>
                                        {PNL_EMPTY_DISPLAY.guidance}
                                    </Text>
                                </View>
                                {periodChips}
                            </>
                        ) : (
                            <>
                                {hero.value !== null && (
                                    <>
                                        <Text style={styles.heroLabel}>{hero.valueLabel}</Text>
                                        <Text
                                            style={styles.heroValue}
                                            numberOfLines={1}
                                            adjustsFontSizeToFit
                                        >
                                            {fmtMoney(hero.value)}
                                        </Text>
                                    </>
                                )}
                                {hero.totalPnL !== null && (
                                    <View style={styles.heroPnlRow}>
                                        <Icon
                                            name={hero.totalPnL < 0 ? "trending-down" : "trending-up"}
                                            size={hero.value !== null ? 18 : 24}
                                            color={signTone(hero.totalPnL)}
                                            type="ionicon"
                                        />
                                        <Text
                                            style={[
                                                hero.value !== null ? styles.heroPnl : styles.heroPnlLarge,
                                                { color: signTone(hero.totalPnL) },
                                            ]}
                                            numberOfLines={1}
                                            adjustsFontSizeToFit
                                            minimumFontScale={0.5}
                                        >
                                            {fmtMoney(hero.totalPnL, { sign: true })}
                                            {hero.pnlPct !== null ? ` (${fmtPct(hero.pnlPct)})` : ""}
                                        </Text>
                                        <Text style={styles.heroPeriod}>{periodLabel} P&L</Text>
                                    </View>
                                )}
                                {periodChips}
                                {shownChart && shownChart.length >= 2 && (
                                    <View style={styles.chartWrap}>
                                        {hasRealizedSeries && (
                                            <View style={styles.chartToggle}>
                                                {[
                                                    ["value", "Value"],
                                                    ["realized", "Realized P&L"],
                                                ].map(([mode, label]) => {
                                                    const active = shownChartMode === mode;
                                                    return (
                                                        <TouchableOpacity
                                                            key={mode}
                                                            activeOpacity={0.8}
                                                            onPress={() => setChartMode(mode)}
                                                            style={[
                                                                styles.chartToggleBtn,
                                                                active && styles.chartToggleBtnActive,
                                                            ]}
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.chartToggleText,
                                                                    active && styles.chartToggleTextActive,
                                                                ]}
                                                            >
                                                                {label}
                                                            </Text>
                                                        </TouchableOpacity>
                                                    );
                                                })}
                                            </View>
                                        )}
                                        <Sparkline
                                            key={shownChartMode}
                                            data={shownChart}
                                            dates={chartDates}
                                            rawPoints={chartRawPoints}
                                            width={heroChartWidth}
                                            height={80}
                                            color={chartColor}
                                            theme={theme}
                                            mode={shownChartMode}
                                        />
                                        <Text style={styles.chartNote}>
                                            {shownChartMode === "realized"
                                                ? "Profit locked in by sells, added up over the period"
                                                : "Value includes deposits and withdrawals"}
                                        </Text>
                                    </View>
                                )}
                                {(hero.realized !== null || hero.unrealized !== null) && (
                                    <View style={styles.heroSplitRow}>
                                        <Text style={styles.heroSplitText}>
                                            Realized{" "}
                                            <Text style={[styles.heroSplitValue, { color: signTone(hero.realized) }]}>
                                                {fmtMoney(hero.realized, { sign: true })}
                                            </Text>
                                        </Text>
                                        <Text style={styles.heroSplitText}>
                                            Unrealized{" "}
                                            <Text style={[styles.heroSplitValue, { color: signTone(hero.unrealized) }]}>
                                                {fmtMoney(hero.unrealized, { sign: true })}
                                            </Text>
                                        </Text>
                                    </View>
                                )}
                            </>
                        )}
                    </View>

                    {hasData && !loading && (
                        <>
                            <WarningsLine
                                warnings={model.warnings}
                                onPress={() => openDetail("warnings")}
                                styles={styles}
                                theme={theme}
                            />
                            <HoldingsSection
                                holdings={model.holdings}
                                styles={styles}
                                theme={theme}
                            />
                            <DebtSection debt={model.debt} styles={styles} theme={theme} />

                            <AnalyticsRow
                                title="Trade Performance"
                                summary={
                                    hasTrades
                                        ? `${fmtWinRate(winRate)} win rate · ${activitySummary}`
                                        : activitySummary
                                }
                                icon="pie-chart-outline"
                                expanded={expandedSection === "trade"}
                                onPress={() => toggleSection("trade")}
                                styles={styles}
                                theme={theme}
                            />
                            {expandedSection === "trade" && (
                                <View style={styles.expandedCard}>
                                    {hasTrades && (
                                        <>
                                            <View style={styles.tradeTop}>
                                                <View style={styles.ringWrap}>
                                                    <WinRateRing winRate={winRate} theme={theme} />
                                                </View>
                                                <View style={styles.bestWorstColumn}>
                                                    <View style={styles.bestWorstCard}>
                                                        <Text style={styles.bwLabel}>
                                                            Best Trade{" "}
                                                            {displayName(data.bestTrade)
                                                                ? `(${displayName(data.bestTrade)})`
                                                                : ""}
                                                        </Text>
                                                        <Text style={[styles.bwValue, { color: theme.mint }]}>
                                                            {data.bestTrade?.pnl != null
                                                                ? fmtUSD(data.bestTrade.pnl)
                                                                : "—"}
                                                        </Text>
                                                    </View>
                                                    <View style={styles.bestWorstCard}>
                                                        <Text style={styles.bwLabel}>
                                                            Worst Trade{" "}
                                                            {displayName(data.worstTrade)
                                                                ? `(${displayName(data.worstTrade)})`
                                                                : ""}
                                                        </Text>
                                                        <Text style={[styles.bwValue, { color: theme.rose }]}>
                                                            {data.worstTrade?.pnl != null
                                                                ? fmtUSD(data.worstTrade.pnl)
                                                                : "—"}
                                                        </Text>
                                                    </View>
                                                </View>
                                            </View>
                                            <View style={styles.statsRow}>
                                                <StatCell
                                                    value={fmtCount(totalTrades)}
                                                    label="Total Trades"
                                                    styles={styles}
                                                />
                                                {winningTrades !== null && (
                                                    <StatCell
                                                        value={winningTrades}
                                                        label="Profitable sells"
                                                        color={theme.mint}
                                                        styles={styles}
                                                    />
                                                )}
                                                {losingTrades !== null && (
                                                    <StatCell
                                                        value={losingTrades}
                                                        label="Losing sells"
                                                        color={theme.rose}
                                                        styles={styles}
                                                    />
                                                )}
                                                {model.trades.other !== null && (
                                                    <StatCell
                                                        value={fmtCount(model.trades.other)}
                                                        label="Buys & other"
                                                        styles={styles}
                                                    />
                                                )}
                                            </View>
                                        </>
                                    )}
                                    {[
                                        ["First activity", model.trades.firstDate && shortDate(model.trades.firstDate)],
                                        ["Last activity", model.trades.lastDate && shortDate(model.trades.lastDate)],
                                        ["Most traded", hasTrades ? model.trades.mostTraded : null],
                                        ["DeFi moves", defiMoveCount > 0 ? String(defiMoveCount) : null],
                                    ]
                                        .filter(([, v]) => v)
                                        .map(([label, v]) => (
                                            <DetailLine key={label} label={label} value={v} styles={styles} />
                                        ))}
                                    {hasTrades && (
                                        <TouchableOpacity
                                            activeOpacity={0.8}
                                            style={styles.detailButton}
                                            onPress={() => openDetail("trade")}
                                        >
                                            <Text style={styles.detailButtonText}>
                                                View Trade Breakdown
                                            </Text>
                                            <Icon
                                                name="chevron-forward"
                                                size={18}
                                                color={theme.text}
                                                type="ionicon"
                                            />
                                        </TouchableOpacity>
                                    )}
                                </View>
                            )}

                            {showCashFlow && (
                                <AnalyticsRow
                                    title="Cash Flow"
                                    summary={metricsSummary}
                                    icon="swap-horizontal-outline"
                                    expanded={expandedSection === "metrics"}
                                    onPress={() => toggleSection("metrics")}
                                    styles={styles}
                                    theme={theme}
                                />
                            )}
                            {showCashFlow && expandedSection === "metrics" && (
                                <View style={styles.expandedCard}>
                                    {hasTradeFlow && (
                                        <>
                                            <Text style={styles.detailSectionLabel}>TRADE USDC FLOW</Text>
                                            <View style={styles.metricCardsRow}>
                                                <MetricCard
                                                    theme={theme}
                                                    label="SPENT"
                                                    value={fmtMoney(data.usdcSpent)}
                                                    styles={styles}
                                                />
                                                <MetricCard
                                                    theme={theme}
                                                    label="RECEIVED"
                                                    value={fmtMoney(data.usdcReceived)}
                                                    styles={styles}
                                                />
                                                <MetricCard
                                                    theme={theme}
                                                    label="NET FLOW"
                                                    value={fmtMoney(data.netUSDCFlow, { sign: true })}
                                                    color={signTone(data.netUSDCFlow)}
                                                    styles={styles}
                                                />
                                            </View>
                                        </>
                                    )}
                                    {hasDefiFlow(data) && (
                                        <>
                                            <Text
                                                style={[
                                                    styles.detailSectionLabel,
                                                    hasTradeFlow && { marginTop: 16 },
                                                ]}
                                            >
                                                DEFI FLOW
                                            </Text>
                                            <DefiFlowCards data={data} theme={theme} styles={styles} />
                                        </>
                                    )}
                                </View>
                            )}

                            <TouchableOpacity
                                style={[styles.secondaryAction, styles.shareButton]}
                                activeOpacity={0.8}
                                onPress={() => setBottomSheet("share")}
                            >
                                <Icon
                                    name="share-social-outline"
                                    size={19}
                                    color={theme.purple}
                                    type="ionicon"
                                />
                                <Text style={styles.secondaryActionText}>Share P&L</Text>
                            </TouchableOpacity>
                        </>
                    )}
                </>
            )}

            {pnlInfo && (
                <View style={styles.hiddenCard} pointerEvents="none">
                    <PnlShareCard
                        ref={pnlCardRef}
                        brandName="SwiftEx Wallet"
                        days={selectedTimeline}
                        totalPnlPercent={data.totalPnL}
                        totalPnlDollar={data.totalUnrealized}
                        winRate={data.winRate}
                        trades={data.tradeCount ?? data.rawCount}
                        bestTrade={data.bestTrade?.pnl}
                        hideTotal={hideTotalPnL}
                    />
                </View>
            )}

            {bottomSheet === "export" && (
                <View style={styles.panelFull}>
                    <View style={styles.inlinePanel}>
                        <View style={styles.inlinePanelHeader}>
                            <Text style={styles.sheetTitle}>Export Custom Range</Text>
                            <TouchableOpacity
                                onPress={() => setBottomSheet(null)}
                                activeOpacity={0.7}
                                style={styles.panelClose}
                            >
                                <Icon name="close" size={20} color={theme.dim} type="ionicon" />
                            </TouchableOpacity>
                        </View>
                        <View style={styles.dateRow}>
                            <TouchableOpacity
                                style={styles.dateBox}
                                onPress={() => setShowFromPicker(true)}
                            >
                                <Text style={styles.dateBoxLabel}>From</Text>
                                <Text style={styles.dateBoxValue}>
                                    {fromDate?.toLocaleDateString()}
                                </Text>
                            </TouchableOpacity>
                            <Icon
                                name="arrow-forward-outline"
                                size={18}
                                color={theme.dim}
                                type="ionicon"
                            />
                            <TouchableOpacity
                                style={styles.dateBox}
                                onPress={() => setShowToPicker(true)}
                            >
                                <Text style={styles.dateBoxLabel}>To</Text>
                                <Text style={styles.dateBoxValue}>
                                    {toDate?.toLocaleDateString()}
                                </Text>
                            </TouchableOpacity>
                        </View>
                        {showFromPicker && (
                            <DateTimePicker
                                value={fromDate}
                                mode="date"
                                display={Platform.OS === "ios" ? "spinner" : "default"}
                                maximumDate={new Date()}
                                onChange={(_, d) => {
                                    setShowFromPicker(Platform.OS === "ios");
                                    if (d) setFromDate(d);
                                }}
                            />
                        )}
                        {showToPicker && (
                            <DateTimePicker
                                value={toDate}
                                mode="date"
                                display={Platform.OS === "ios" ? "spinner" : "default"}
                                maximumDate={new Date()}
                                minimumDate={fromDate}
                                onChange={(_, d) => {
                                    setShowToPicker(Platform.OS === "ios");
                                    if (d) setToDate(d);
                                }}
                            />
                        )}
                        <TouchableOpacity
                            style={styles.sheetBtn}
                            onPress={handleDownload}
                            disabled={isDownloading}
                        >
                            {isDownloading ? (
                                <ActivityIndicator color={theme.text} />
                            ) : (
                                <Text style={styles.sheetBtnText}>Generate Statement</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </View>
            )}

            {bottomSheet === "share" && (
                <View style={styles.panelFull}>
                    <View style={styles.inlinePanel}>
                        <View style={styles.inlinePanelHeader}>
                            <Text style={styles.sheetTitle}>Share P&L Card</Text>
                            <TouchableOpacity
                                onPress={() => setBottomSheet(null)}
                                activeOpacity={0.7}
                                style={styles.panelClose}
                            >
                                <Icon name="close" size={20} color={theme.dim} type="ionicon" />
                            </TouchableOpacity>
                        </View>
                        <View style={styles.toggleRow}>
                            <Text style={styles.toggleLabel}>Hide total P&L amount</Text>
                            <TouchableOpacity
                                onPress={() => setHideTotalPnL((v) => !v)}
                                style={[
                                    styles.toggle,
                                    { backgroundColor: hideTotalPnL ? theme.mint : theme.border },
                                ]}
                            >
                                <View
                                    style={[
                                        styles.toggleKnob,
                                        { alignSelf: hideTotalPnL ? "flex-end" : "flex-start" },
                                    ]}
                                />
                            </TouchableOpacity>
                        </View>
                        <TouchableOpacity
                            style={styles.sheetBtn}
                            onPress={async () => {
                                try {
                                    if (pnlCardRef.current?.share)
                                        await pnlCardRef.current.share();
                                    else await Share.share({ message: "SwiftEx P&L" });
                                } catch (e) {
                                    console.log(e);
                                }
                                setBottomSheet(null);
                            }}
                        >
                            <Text style={styles.sheetBtnText}>Share</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            )}
        </View>
    );
};

const createStyles = (theme) =>
    StyleSheet.create({
        container: { flex: 1 },
        sectionHeader: {
            flexDirection: "row",
            alignItems: "flex-end",
            justifyContent: "space-between",
        },
        titleWrap: { flex: 1 },
        secTitle: {
            color: theme.text,
            fontSize: 17,
            fontWeight: "800",
            letterSpacing: -0.2,
        },
        freshnessTag: { color: theme.dim, fontSize: 11, marginTop: 3 },
        // Note: theme.border/dim can be 8-digit hex in light mode, so alpha is
        // only ever appended to purple / warn / bg / card below.
        chipRow: { flexDirection: "row", gap: 6, marginTop: 14, marginBottom: 4 },
        chip: {
            minWidth: 48,
            height: 30,
            paddingHorizontal: 12,
            borderRadius: 15,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.bg,
        },
        chipActive: { backgroundColor: theme.purple },
        chipText: { color: theme.dim, fontSize: 13, fontWeight: "700" },
        chipTextActive: { color: "#fff" },
        heroCard: {
            backgroundColor: theme.card,
            borderRadius: 16,
            padding: 16,
            marginBottom: 12,
            marginTop: 10,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        heroLabel: { color: theme.dim, fontSize: 12, fontWeight: "600" },
        heroValue: {
            color: theme.text,
            fontSize: 34,
            fontWeight: "800",
            letterSpacing: -0.8,
            marginTop: 2,
        },
        heroPnlRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
        heroPnl: { fontSize: 16, fontWeight: "800", flexShrink: 1 },
        heroPnlLarge: { fontSize: 28, fontWeight: "800", letterSpacing: -0.5, flexShrink: 1 },
        heroPeriod: { color: theme.dim, fontSize: 12, fontWeight: "600" },
        heroSplitRow: {
            flexDirection: "row",
            justifyContent: "space-between",
            marginTop: 8,
            paddingTop: 10,
            borderTopWidth: 0.5,
            borderTopColor: theme.border,
        },
        heroSplitText: { color: theme.dim, fontSize: 12, fontWeight: "600" },
        heroSplitValue: { fontWeight: "800" },
        emptyHero: { alignItems: "center", paddingTop: 18, paddingBottom: 6, gap: 6 },
        emptyHeroTitle: { color: theme.text, fontSize: 15, fontWeight: "800" },
        emptyHeroSub: { color: theme.dim, fontSize: 12 },
        warnLine: {
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
            marginBottom: 12,
            borderRadius: 12,
            backgroundColor: `${theme.warn}18`,
        },
        warnLineText: { flex: 1, color: theme.text, fontSize: 12, fontWeight: "600" },
        sectionCard: {
            backgroundColor: theme.card,
            borderRadius: 16,
            paddingHorizontal: 16,
            paddingTop: 14,
            paddingBottom: 6,
            marginBottom: 12,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        sectionCardHeader: {
            flexDirection: "row",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 10,
            marginBottom: 4,
        },
        sectionCardTitle: { color: theme.text, fontSize: 15, fontWeight: "800" },
        sectionCardMeta: { flexShrink: 1, color: theme.dim, fontSize: 11, fontWeight: "600" },
        sectionFootnote: { color: theme.dim, fontSize: 11, paddingVertical: 8 },
        tokenIcon: { width: 34, height: 34, borderRadius: 17, marginRight: 12 },
        tokenIconFallback: {
            backgroundColor: `${theme.purple}1F`,
            alignItems: "center",
            justifyContent: "center",
        },
        tokenIconLetter: { color: theme.purple, fontSize: 14, fontWeight: "800" },
        holdingRow: {
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 12,
            borderBottomWidth: 0.5,
            borderBottomColor: theme.border,
        },
        holdingRowLast: { borderBottomWidth: 0 },
        holdingMain: { flex: 1, minWidth: 0, marginRight: 10 },
        holdingTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
        holdingLabel: { flexShrink: 1, color: theme.text, fontSize: 14, fontWeight: "700" },
        holdingSub: { color: theme.dim, fontSize: 11.5, marginTop: 3 },
        holdingRight: { alignItems: "flex-end", maxWidth: "45%" },
        holdingValue: { color: theme.text, fontSize: 14, fontWeight: "800" },
        holdingPnl: { fontSize: 11.5, fontWeight: "700", marginTop: 3 },
        earnTag: {
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 6,
            backgroundColor: `${theme.purple}22`,
        },
        earnTagText: { color: theme.purple, fontSize: 10, fontWeight: "800" },
        closedToggle: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 10,
            borderTopWidth: 0.5,
            borderTopColor: theme.border,
        },
        closedToggleText: { color: theme.dim, fontSize: 12, fontWeight: "700" },
        closedRow: {
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 10,
            paddingLeft: 4,
        },
        closedLabel: { flexShrink: 1, color: theme.dim, fontSize: 13, fontWeight: "700" },
        debtRow: {
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            paddingVertical: 6,
        },
        debtLabel: { color: theme.dim, fontSize: 13, fontWeight: "600" },
        debtValue: { fontSize: 14, fontWeight: "800" },
        debtSubRow: { flexDirection: "row", justifyContent: "space-between", paddingLeft: 8 },
        debtSubLabel: { color: theme.dim, fontSize: 11, paddingBottom: 4 },
        debtNetRow: {
            marginTop: 4,
            paddingTop: 10,
            paddingBottom: 10,
            borderTopWidth: 0.5,
            borderTopColor: theme.border,
        },
        debtNetLabel: { color: theme.text, fontSize: 14, fontWeight: "800" },
        debtNetValue: { fontSize: 16, fontWeight: "900" },
        linkText: { color: theme.purple, fontSize: 12, fontWeight: "700", marginTop: 8 },
        shareButton: { flex: 0, marginTop: 4 },
        metricCardsRow: { flexDirection: "row", gap: 7 },
        metricCard: {
            flex: 1,
            minWidth: 0,
            minHeight: 48,
            padding: 9,
            borderRadius: 10,
            backgroundColor: `${theme.bg}60`,
            borderWidth: 0.7,
            borderColor: `${theme.border}C0`,
            justifyContent: "center",
        },
        metricCardLarge: {
            flex: 1.25,
            borderColor: theme.purple,
            borderWidth: 1.1,
        },
        metricCardLabel: {
            color: theme.dim,
            fontSize: 9,
            fontWeight: "800",
            letterSpacing: 0.4,
            marginBottom: 5,
        },
        metricCardValue: { color: theme.text, fontSize: 12.5, fontWeight: "900" },
        metricCardValueLarge: { fontSize: 24, letterSpacing: -0.5 },
        chartWrap: { marginTop: 6, alignItems: "flex-start" },
        chartNote: { color: theme.dim, fontSize: 10.5, marginTop: 8 },
        chartToggle: {
            flexDirection: "row",
            alignSelf: "flex-start",
            marginBottom: 6,
            padding: 2,
            borderRadius: 8,
            backgroundColor: `${theme.border}55`,
        },
        methodRow: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginTop: 10,
        },
        methodLabel: { color: theme.dim, fontSize: 12, fontWeight: "600" },
        methodToggle: {
            flexDirection: "row",
            padding: 3,
            borderRadius: 999,
            backgroundColor: theme.card,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        methodBtn: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999 },
        methodBtnActive: { backgroundColor: theme.purple },
        methodText: { color: theme.dim, fontSize: 12, fontWeight: "800", letterSpacing: 0.3 },
        methodTextActive: { color: "#fff" },
        chartToggleBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
        chartToggleBtnActive: { backgroundColor: `${theme.purple}33` },
        chartToggleText: { color: theme.dim, fontSize: 11, fontWeight: "700" },
        chartToggleTextActive: { color: theme.text },
        vaultDetails: {
            paddingLeft: 46,
            paddingBottom: 8,
            borderBottomWidth: 0.5,
            borderBottomColor: theme.border,
        },
        loadingWrap: { alignItems: "center", paddingVertical: 24, gap: 10 },
        loadingText: { color: theme.dim, fontSize: 12 },
        noChartWrap: { alignItems: "center", paddingVertical: 24, gap: 6 },
        noChartText: {
            color: theme.dim,
            fontSize: 13,
            fontWeight: "700",
            marginTop: 6,
        },
        noChartSub: { color: theme.dim, fontSize: 11, opacity: 0.7 },
        emptyState: { alignItems: "center", paddingVertical: 40, gap: 10 },
        emptyStateText: { color: theme.text, fontSize: 14, fontWeight: "700" },
        emptyStateSub: { color: theme.dim, fontSize: 12 },
        emptyListState: {
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingVertical: 16,
            justifyContent: "center",
        },
        emptyListText: { color: theme.dim, fontSize: 12, fontWeight: "600" },
        analyticsRow: {
            minHeight: 60,
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 11,
            paddingVertical: 9,
            marginBottom: 7,
            borderRadius: 12,
            backgroundColor: theme.card,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        analyticsRowExpanded: {
            marginBottom: 0,
            borderColor: theme.purple,
            borderBottomLeftRadius: 4,
            borderBottomRightRadius: 4,
        },
        analyticsIcon: {
            width: 32,
            height: 32,
            borderRadius: 9,
            marginRight: 10,
            alignItems: "center",
            justifyContent: "center",
        },
        analyticsCopy: { flex: 1 },
        analyticsTitle: {
            color: theme.text,
            fontSize: 14,
            fontWeight: "800",
            marginBottom: 3,
        },
        analyticsSummary: { color: theme.dim, fontSize: 10.5 },
        expandedCard: {
            backgroundColor: theme.card,
            borderWidth: 0.8,
            borderColor: theme.border,
            borderTopWidth: 0,
            borderRadius: 12,
            borderTopLeftRadius: 0,
            borderTopRightRadius: 0,
            padding: 13,
            marginBottom: 7,
        },
        tradeTop: { flexDirection: "row", alignItems: "center" },
        ringWrap: { width: 116, alignItems: "center" },
        bestWorstColumn: { flex: 1, gap: 8 },
        bestWorstCard: {
            minHeight: 58,
            padding: 9,
            borderRadius: 10,
            justifyContent: "center",
            backgroundColor: `${theme.bg}65`,
            borderWidth: 0.8,
            borderColor: `${theme.border}A0`,
        },
        bwLabel: {
            color: theme.dim,
            fontSize: 9.5,
            fontWeight: "700",
            marginBottom: 4,
        },
        bwValue: { fontSize: 15, fontWeight: "900" },
        statsRow: {
            flexDirection: "row",
            marginTop: 12,
            paddingVertical: 11,
            borderTopWidth: 0.8,
            borderBottomWidth: 0.8,
            borderColor: `${theme.border}55`,
        },
        statCell: { flex: 1, minWidth: 0, alignItems: "center" },
        statValue: {
            color: theme.text,
            fontSize: 16,
            fontWeight: "900",
            marginBottom: 3,
        },
        statLabel: {
            color: theme.dim,
            fontSize: 8.5,
            textAlign: "center",
            lineHeight: 11,
        },
        detailButton: {
            height: 42,
            marginTop: 11,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 0.8,
            borderColor: theme.border,
            backgroundColor: `${theme.bg}50`,
            alignItems: "center",
            justifyContent: "space-between",
            flexDirection: "row",
        },
        detailButtonText: { color: theme.text, fontSize: 11, fontWeight: "800" },
        detailHeader: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: hp(0.8),
            paddingHorizontal: 4,
            marginBottom: 14,
        },
        backButton: {
            width: 36,
            height: 36,
            borderRadius: 10,
            backgroundColor: `${theme.bg}70`,
            alignItems: "center",
            justifyContent: "center",
        },
        detailTitle: { color: theme.text, fontSize: 16, fontWeight: "800" },
        detailScroll: { paddingBottom: 30, paddingHorizontal: 2 },
        detailHeroRow: {
            flexDirection: "row",
            alignItems: "center",
            marginBottom: 12,
        },
        detailRing: { width: 114, alignItems: "center" },
        detailBestWorst: { flex: 1, gap: 8 },
        detailSectionLabel: {
            color: theme.dim,
            fontSize: 9,
            fontWeight: "900",
            letterSpacing: 0.6,
            marginBottom: 9,
        },
        detailListCard: {
            marginTop: 11,
            padding: 12,
            borderRadius: 11,
            backgroundColor: `${theme.bg}55`,
            borderWidth: 0.8,
            borderColor: `${theme.border}B0`,
        },
        rowBetween: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
        },
        detailLine: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 8,
            borderBottomWidth: 0.5,
            borderBottomColor: `${theme.border}50`,
        },
        detailLineLabel: { color: theme.dim, fontSize: 10.5 },
        detailLineValue: {
            color: theme.text,
            fontSize: 11,
            fontWeight: "800",
            textAlign: "right",
            maxWidth: "60%",
        },
        tableHeader: {
            flexDirection: "row",
            paddingBottom: 7,
            borderBottomWidth: 0.5,
            borderBottomColor: `${theme.border}60`,
        },
        tableHeaderCell: {
            flex: 1,
            textAlign: "right",
            color: theme.dim,
            fontSize: 8.5,
            fontWeight: "800",
        },
        tableRow: {
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 9,
            borderBottomWidth: 0.5,
            borderBottomColor: `${theme.border}40`,
        },
        tableCell: { flex: 1, color: theme.dim, fontSize: 10, textAlign: "right" },
        tradeHistoryRow: {
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingVertical: 9,
            borderBottomWidth: 0.5,
            borderBottomColor: `${theme.border}40`,
        },
        sideBadge: {
            minWidth: 42,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: 6,
            alignItems: "center",
        },
        sideBadgeText: { fontSize: 8, fontWeight: "900" },
        warnBox: {
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            padding: 10,
            marginBottom: 10,
            borderRadius: 11,
            backgroundColor: `${theme.warn}18`,
        },
        warnTitle: { fontSize: 11, fontWeight: "900", marginBottom: 2 },
        warnSub: { color: theme.dim, fontSize: 9.5 },
        positionCard: {
            marginTop: 10,
            padding: 11,
            borderRadius: 10,
            backgroundColor: `${theme.bg}55`,
        },
        positionRow: { flexDirection: "row", gap: 8 },
        positionAsset: { color: theme.text, fontSize: 15, fontWeight: "900" },
        positionValue: { color: theme.text, fontSize: 12, fontWeight: "900" },
        positionMeta: { color: theme.dim, fontSize: 8, marginTop: 2 },
        infoExplain: { color: theme.dim, fontSize: 11, lineHeight: 17 },
        infoModalBody: {
            alignItems: "center",
            paddingHorizontal: 12,
            paddingTop: 10,
        },
        infoIcon: {
            width: 58,
            height: 58,
            borderRadius: 29,
            backgroundColor: `${theme.purple}18`,
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 16,
        },
        infoTitle: {
            color: theme.text,
            fontSize: 20,
            fontWeight: "900",
            marginBottom: 14,
        },
        infoText: {
            color: theme.dim,
            fontSize: 12,
            lineHeight: 18,
            textAlign: "center",
            marginBottom: 12,
        },
        bullet: {
            alignSelf: "stretch",
            color: theme.text,
            fontSize: 11,
            lineHeight: 18,
        },
        secondaryAction: {
            flex: 1,
            height: 39,
            borderRadius: 11,
            borderWidth: 0.8,
            borderColor: theme.border,
            backgroundColor: theme.card,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
        },
        secondaryActionText: {
            color: theme.purple,
            fontSize: 14,
            fontWeight: "800",
        },
        hiddenCard: { position: "absolute", top: -9999, left: -9999 },
        panelFull: { flex: 1, width: "100%", justifyContent: "flex-start" },
        inlinePanel: {
            backgroundColor: theme.card,
            borderRadius: 16,
            padding: 18,
            marginBottom: 12,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        inlinePanelHeader: {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 16,
        },
        panelClose: {
            width: 32,
            height: 32,
            borderRadius: 8,
            backgroundColor: theme.bg,
            alignItems: "center",
            justifyContent: "center",
        },
        sheetTitle: {
            color: theme.text,
            fontSize: 17,
            fontWeight: "800",
            textAlign: "center",
            marginBottom: 20,
        },
        dateRow: {
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            marginBottom: 20,
        },
        dateBox: {
            flex: 1,
            padding: 12,
            borderRadius: 12,
            backgroundColor: `${theme.bg}55`,
            borderWidth: 0.8,
            borderColor: theme.border,
        },
        dateBoxLabel: { color: theme.dim, fontSize: 10, marginBottom: 4 },
        dateBoxValue: { color: theme.text, fontSize: 13, fontWeight: "700" },
        toggleRow: {
            flexDirection: "row",
            alignItems: "center",
            paddingVertical: 14,
        },
        toggleLabel: { flex: 1, color: theme.dim, fontSize: 14 },
        toggle: {
            width: 44,
            height: 26,
            padding: 2,
            borderRadius: 13,
            justifyContent: "center",
        },
        toggleKnob: {
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: theme.text,
        },
        sheetBtn: {
            minHeight: 46,
            marginTop: 12,
            borderRadius: 12,
            backgroundColor: theme.purple,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 18,
        },
        sheetBtnText: { color: "#fff", fontSize: 14, fontWeight: "900" },
    });

export default React.memo(PnlOverView);