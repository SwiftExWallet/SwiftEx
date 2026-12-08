import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  FlatList,
  Image,
  Modal,
  ActivityIndicator,
  StatusBar,
  Platform,
} from "react-native";
import { useSelector } from "react-redux";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  widthPercentageToDP as wp,
  heightPercentageToDP as hp,
} from "react-native-responsive-screen";
import Icon from "../../../../../icon";
import { LineChart } from "react-native-gifted-charts";
import LinearGradient from "react-native-linear-gradient";
import Svg,
{
  Polyline,
  Defs,
  LinearGradient as SvgGrad,
  Stop,
  Path
} from "react-native-svg";
import { ENVIRONMENT, STELLAR_URL } from "../../../../constants";
import PnlOverView from "../../../../reusables/PnlOverView";
import { colors } from "../../../../../Screens/ThemeColorsConfig";
import Clipboard from "@react-native-clipboard/clipboard";
import { alert } from "../../../../reusables/Toasts";
import { TESTNET_CHART_URL } from "../../../../../utilities/stellarAssets";
import { IS_TESTNET } from "../../../../../utilities/networkScope";

const ACCENT = "#635BFF";
const GREEN = "#4ADE80";
const RED = "#F87171";

const Sparkline = ({ data, width = 120, height = 40, color = GREEN }) => {
  if (!data || data.length < 2) return null;
  const max = Math.max(...data), min = Math.min(...data), range = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * width},${height - ((v - min) / range) * (height - 4)}`).join(" ");
  const areaD = `M0,${height} L${pts.split(" ").map(p => p).join(" L")} L${width},${height} Z`;
  return (
    <Svg width={width} height={height}>
      <Defs>
        <SvgGrad id="sparkFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor={color} stopOpacity="0.2" />
          <Stop offset="100%" stopColor={color} stopOpacity="0" />
        </SvgGrad>
      </Defs>
      <Path d={areaD} fill="url(#sparkFill)" />
      <Polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
};

export const HomeView = () => {
  const prvValue = useRef(null);
  const [openChartApi, setOpenChartApi] = useState(false);
  const [chartIndex, setChartIndex] = useState(0);
  const [stellarKey, setStellarKey] = useState(null);
  const [loadingKey, setLoadingKey] = useState(true);
  const [apiData, setApiData] = useState([]);
  const [apiDataLoading, setApiDataLoading] = useState(false);
  const [lineColor, setLineColor] = useState(GREEN);
  const [pointsData, setPointsData] = useState(0);
  const [pointsDataTime, setPointsDataTime] = useState("");
  const [pnl, setPnl] = useState(null);
  const [ordersCount, setOrdersCount] = useState(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const state = useSelector((s) => s);
  const theme = state.THEME.THEME ? colors.dark : colors.light;
  const st = useMemo(() => getStyles(theme), [theme]);
  const navigation = useNavigation();
  const focused = useIsFocused();
  const MAINNET_CHART_API = [
    { id: 0, name: "XLM", name_0: "USDC", url: "https://horizon.stellar.lobstr.co/trade_aggregations?base_asset_type=native&counter_asset_type=credit_alphanum4&counter_asset_code=USDC&counter_asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN&start_time=1722320811000&resolution=60000&offset=0&limit=30&order=desc", img_0: 'https://s2.coinmarketcap.com/static/img/coins/64x64/512.png', img: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png" },
    { id: 1, name: "ETH", name_0: "USDC", url: "https://horizon.stellar.lobstr.co/trade_aggregations?base_asset_type=credit_alphanum4&base_asset_code=ETH&base_asset_issuer=GBFXOHVAS43OIWNIO7XLRJAHT3BICFEIKOJLZVXNT572MISM4CMGSOCC&counter_asset_type=credit_alphanum4&counter_asset_code=USDC&counter_asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN&start_time=1722320811000&resolution=60000&offset=0&limit=30&order=desc", img: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png", img_0: "https://tokens.pancakeswap.finance/images/0x2170Ed0880ac9A755fd29B2688956BD959F933F8.png" },
    { id: 2, name: "XLM", name_0: "EURC", url: "https://horizon.stellar.lobstr.co/trade_aggregations?base_asset_type=native&counter_asset_type=credit_alphanum4&counter_asset_code=EURC&counter_asset_issuer=GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2&start_time=1722322255000&resolution=60000&offset=0&limit=30&order=desc", img: "https://assets.coingecko.com/coins/images/26045/thumb/euro-coin.png?1655394420", img_0: 'https://s2.coinmarketcap.com/static/img/coins/64x64/512.png' },
    { id: 3, name: "USDC", name_0: "EURC", url: "https://horizon.stellar.org/trade_aggregations?base_asset_type=credit_alphanum4&base_asset_code=USDC&base_asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN&counter_asset_type=credit_alphanum4&counter_asset_code=EURC&counter_asset_issuer=GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2&start_time=1722229906000&resolution=900000&offset=0&limit=30&order=desc", img: "https://assets.coingecko.com/coins/images/26045/thumb/euro-coin.png?1655394420", img_0: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png" },
  ]

  const CHART_API = IS_TESTNET
    ? [{ ...MAINNET_CHART_API[0], url: TESTNET_CHART_URL }]
    : MAINNET_CHART_API;

  const tools = [
    { name: "Manage\nAssets", icon: "grid", provider: "feather", color: "#A855F7" },
    { name: "Fiat\nAccess", icon: "attach-money", provider: "material", color: "#22C55E" },
    { name: "Pending\nTrades", icon: "timeline-clock-outline", provider: "materialCommunity", color: "#6366F1" },
    { name: "Transaction\nHistory", icon: "history", provider: "material", color: "#6366F1" },
    { name: "Import Wallet", icon: "download", provider: "feather", color: "#3B82F6" },
  ];

  const fmtPnlUsd = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "$0.00";
    return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };
  const PnlOverViewConfig = [
    { label: `USDC Spent`, val: fmtPnlUsd(pnl?.usdcSpent), icon: 'cloud-upload-outline', color: '#6366f1' },
    { label: `USDC Received`, val: fmtPnlUsd(pnl?.usdcReceived), icon: 'cloud-download-outline', color: '#8b5cf6' },
    { label: `Total Trades`, val: `${pnl?.tradeCount ?? pnl?.rawCount ?? pnl?.trades?.length ?? 0}`, icon: 'swap-horizontal-outline', color: '#ec4899' },
    { label: `Total Positions`, val: `${pnl?.positionCount ?? pnl?.positions?.length ?? 0}`, icon: 'folder-open-outline', color: '#f59e0b' },
    { label: `Net USDC Flow`, val: fmtPnlUsd(pnl?.netUSDCFlow), icon: 'git-compare-outline', color: '#06b6d4' },
    { label: `Total Realized`, val: fmtPnlUsd(pnl?.totalRealized), icon: 'cash-outline', color: '#10b981' },
    { label: `Total Unrealized`, val: fmtPnlUsd(pnl?.totalUnrealized), icon: 'trending-up-outline', color: '#3b82f6' },
    ...(pnl?.defiPositions?.length ? [
      { label: `DeFi Deposited`, val: fmtPnlUsd(pnl?.defiUsdcDeposited), icon: 'layers-outline', color: '#14b8a6' },
      { label: `DeFi Withdrawn`, val: fmtPnlUsd(pnl?.defiUsdcWithdrawn), icon: 'exit-outline', color: '#0ea5e9' },
      { label: `DeFi Value`, val: fmtPnlUsd(pnl.defiPositions.reduce((s, p) => s + (Number(p?.currentValue) || 0), 0)), icon: 'wallet-outline', color: '#22c55e' },
    ] : []),
  ]

  const getData = useCallback(() => {
    setLoadingKey(true);
    try { setStellarKey(state.STELLAR_PUBLICK_KEY || null); } catch (e) { }
    finally { setLoadingKey(false); }
  }, [state.STELLAR_PUBLICK_KEY]);

  useEffect(() => { if (focused) getData(); }, [focused, getData]);

  const fetchChart = useCallback(async () => {
    try {
      setApiDataLoading(true);
      const res = await fetch(CHART_API[chartIndex].url);
      const json = await res.json();
      const records = json._embedded?.records || [];
      setApiData(records);
      if (records.length > 1) {
        setPointsData(records[0]?.close || 0);
        setPointsDataTime(new Date(parseInt(records[0]?.timestamp, 10)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        setLineColor(parseFloat(records[0]?.close) > parseFloat(records[1]?.close) ? GREEN : RED);
      }
    } catch (e) { } finally { setApiDataLoading(false); }
  }, [chartIndex]);
  useEffect(() => { fetchChart(); }, [fetchChart]);

  const fetchOrders = useCallback(async () => {
    if (!stellarKey) return;
    setOrdersLoading(true);
    try {
      const res = await fetch(`${STELLAR_URL.URL}/accounts/${stellarKey}/offers?limit=200&order=desc`);
      const json = await res.json();
      setOrdersCount((json._embedded?.records || []).length);
    } catch (e) { } finally { setOrdersLoading(false); }
  }, [stellarKey]);
  useEffect(() => { if (focused) fetchOrders(); }, [focused, fetchOrders]);
  const nav = (i) => { [() => navigation.navigate("newOffer_modal"), () =>
      navigation.navigate("Bridge", {
        tabs: ENVIRONMENT==="TESTNET"?["depositCCTP"]:["deposit","depositCCTP"],
        title: "Bridge",
      }), () => navigation.navigate("Bridge", {
        tabs: ENVIRONMENT==="TESTNET"?["withdrawCCTP"]:["withdraw","withdrawCCTP"],
        title: "Bridge",
      })][i]?.(); };
  const toolNav = (i) => { [() => navigation.navigate("Assets_manage"), () => navigation.navigate("payout"), () => navigation.navigate("StellarOffers"), () => navigation.navigate("StellarTransactions"), () => navigation.navigate("WalletNetworkSelection", { selectionType: "importForSetupedApp", backScreenName: "ExchangeHome" }),][i]?.(); };

  const usdcBal = state?.assetData?.find(b => b.asset_code === "USDC")?.balance || "0.00";
  const portfolioVal = state?.totalStellarInUSD || "0.00";
  const rawCloses = apiData?.slice()?.reverse()?.map((r) => parseFloat(r?.close));
  const minChartValue = rawCloses?.length ? Math.min(...rawCloses) : 0;
  const maxChartValue = rawCloses?.length ? Math.max(...rawCloses) : 0;
  const chartRangeValue = maxChartValue - minChartValue || 1;
  const chartData = rawCloses?.map((val) => ({
    value: 10 + ((val - minChartValue) / chartRangeValue) * 80,
    originalValue: val,
  }));

  const renderAssetPairItem = ({ item }) => (
    <TouchableOpacity
      onPress={() => {
        setChartIndex(item.id);
        setOpenChartApi(false);
      }}
      style={st.chooseItemContainer}
    >
      <Image source={{ uri: item.img_0 }} style={{ width: wp(9), height: hp(4) }} />
      <Text style={st.chooseItemText}>{item.name}</Text>
      <Icon name={"arrow-right"} type={"materialCommunity"} size={19} color={theme.headingTx} />
      <Image source={{ uri: item.img }} style={{ width: wp(9), height: hp(4), marginLeft: wp(0) }} />
      <Text style={st.chooseItemText}>{item.name_0}</Text>
    </TouchableOpacity>
  );

  const renderStatCard = useCallback(({ item: s }) => (
    <View style={st.statCard}>
      <View style={[st.statIconBg, { backgroundColor: s.color + '20' }]}>
        <Icon name={s.icon} type="ionicon" size={14} color={s.color} />
      </View>
      <Text style={st.statLbl} numberOfLines={1}>{s?.label}</Text>
      <Text style={[st.statVal, { color: s.color }]} numberOfLines={1}>{s?.val}</Text>
      <View style={[st.statBar, { backgroundColor: s.color }]} />
    </View>
  ), [pnl]);

  const copyToClipboard = (data) => {
    if (!data) return;
    Clipboard.setString(data);
    alert("success", "Copied");
  };

  return (
    <View style={st.container}>
      <StatusBar barStyle="light-content" />

      <ScrollView ref={prvValue} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: hp(10) }}>

        <LinearGradient
          colors={state.THEME.THEME?['#2E2E5D', '#12121A', '#0B0B0F']: ['#e7e6e2ff', '#F7F6FC', '#ECEBF7']}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={Platform.OS==="android"?st.portfolioCard:st.portfolioCardIos}
        >
          <View style={st.portfolioInfo}>
            <View style={st.row}>
              <Text style={[st.label,{color:theme.headingTx}]}>Balance</Text>
              <Icon name={state && state.isTotalInUSDVisible?"eye-off-outline":"eye-outline"} type="ionicon" size={14} color={theme.cardSubTx} style={{ marginLeft: 6 }}/>
            </View>
            <Text style={[st.balance,{color:theme.headingTx}]}>${state && state.isTotalInUSDVisible?portfolioVal:"X.XX"}</Text>
            <View style={st.row}>
              <Text style={[st.percentage,{color:theme.inactiveTx}]}><Text style={st.subLabel}>Stellar DEX</Text></Text>
            </View>

            <View style={[st.walletSelector, { borderColor: theme.cardSubTx }]}>
              {loadingKey && !stellarKey ? (
                <ActivityIndicator size="small" color={theme.buttonColor} />
              ) : (
                <View style={st.walletKeyRow}>
                  <Text style={[st.textColor, { color: theme.inactiveTx }]}>Active Wallet: </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={st.walletKeyScroll}
                  >
                    <Text style={[st.textColor, { color: theme.inactiveTx }]}>
                      {stellarKey}
                    </Text>
                  </ScrollView>
                </View>
              )}

              <TouchableOpacity
                onPress={() => copyToClipboard(stellarKey)}
                style={st.copyBtn}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Icon
                  name="content-copy"
                  type="materialCommunity"
                  color={theme.buttonColor}
                  size={24}
                  style={{ marginLeft: wp(1) }}
                />
              </TouchableOpacity>
            </View>
          </View>

          <View style={[st.feeBadge,{borderColor:theme.inactiveTx}]}>
            <Text style={[st.feeText,{color:theme.inactiveTx}]}>Avg. Network Fee</Text>
            <Text style={[st.feeValue,{color:theme.headingTx}]}>~ 0.00001 XLM</Text>
          </View>

          <View style={st.abstractCircle} />

          <View style={Platform.OS==="android"?st.actRow:st.actRowIOS}>
            <TouchableOpacity style={[Platform.OS==="android"?st.actSmall:st.actSmallIOS, { backgroundColor: theme.bg }]} onPress={() => nav(0)}>
              <Icon name="candlestick-chart" type="material" size={Platform.OS==="android"?22:18} color={theme.headingTx} />
              <View style={{ marginLeft: 10 }}>
                <Text style={[st.actTitle,{color:theme.headingTx}]}>Trade</Text>
                <Text style={[st.actSub,{color:theme.inactiveTx}]}>Trade Assets</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={[Platform.OS==="android"?st.actSmall:st.actSmallIOS,{backgroundColor:theme.bg}]} onPress={() => nav(1)}>
              <Icon name="arrow-down-circle" type="feather" size={Platform.OS==="android"?20:18} color={theme.headingTx} />
              <View style={{ marginLeft: 10 }}>
                <Text style={[st.actTitle,{color:theme.headingTx}]}>Deposit</Text>
                <Text style={[st.actSub,{color:theme.inactiveTx}]}>USDC</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={[Platform.OS==="android"?st.actSmall:st.actSmallIOS,{backgroundColor:theme.bg}]} onPress={() => nav(2)}>
              <Icon name="arrow-up-circle" type="feather" size={Platform.OS==="android"?20:18} color={theme.headingTx} />
              <View style={{ marginLeft: 10 }}>
                <Text style={[st.actTitle,{color:theme.headingTx}]}>Withdraw</Text>
                <Text style={[st.actSub,{color:theme.inactiveTx}]}>USDC</Text>
              </View>
            </TouchableOpacity>
          </View>
        </LinearGradient>

        <View style={st.secPnl}>
          <PnlOverView stellarKey={stellarKey} onSummaryUpdate={setPnl} activeTheme={theme} />
        </View>

        <View style={st.secMoreOp}>
          <Text style={st.secTitle}>More Options</Text>
          <View style={st.moreRow}>
            {tools.slice(0, 4).map((t, i) => (
              <TouchableOpacity key={i} style={st.moreOpTile} activeOpacity={0.8} onPress={() => toolNav(i)}>
                <View style={[st.moreOpIconBox,{backgroundColor:t.color+25}]}>
                  <Icon name={t.icon} type={t.provider} size={20} color={t.color} />
                </View>
                <Text style={st.moreOpLabel}>{t.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={st.chartSec}>
          <View style={st.chartTopCon}>
            <View>
              <Text style={st.priceText}>${pointsData || 0.0}</Text>
              <Text style={st.priceTime}>{pointsDataTime || "--:--:--"}</Text>
            </View>
            <TouchableOpacity
              style={st.tradeButton}
              onPress={() => setOpenChartApi(true)}
              accessibilityLabel="Change asset pair for trade"
            >
              <Text style={st.tradeButtonText}>
                {CHART_API[chartIndex]?.name}
                {" "}
                <Icon name={"arrow-right"} type={"materialCommunity"} size={14} color={theme.headingTx} />
                {" "}
                {CHART_API[chartIndex].name_0}
              </Text>
              <Icon name={"expand-more"} type={"material"} color={theme.cardSubTx} size={24} />
            </TouchableOpacity>
          </View>

          {apiDataLoading ? (
            <ActivityIndicator color={ACCENT} size={"large"} style={{ marginVertical: hp(4) }} />
          ) : (
            <LineChart
              data={chartData}
              adjustToWidth
              width={wp(82)}
              height={hp(20)}
              color={lineColor}
              thickness={2}
              curved
              areaChart
              startFillColor={lineColor}
              startOpacity={0.3}
              endFillColor={lineColor}
              endOpacity={0}
              hideDataPoints
              hideYAxisText
              hideXAxisText
              hideAxesAndRules
              initialSpacing={0}
              endSpacing={0}
              maxValue={100}
              pointerConfig={{
                pointerStripHeight: hp(26),
                pointerStripColor: "rgba(255,255,255,0.15)",
                pointerStripWidth: 1,
                pointerColor: lineColor,
                radius: 5,
                pointerLabelWidth: 110,
                pointerLabelHeight: 95,
                activatePointersOnLongPress: false,
                autoAdjustPointerLabelPosition: true,
                pointerLabelComponent: (items) => {
                  const val = items?.[0]?.originalValue;
                  if (prvValue.current !== val) {
                    prvValue.current = val;
                    setTimeout(() => setPointsData(val), 0);
                  }
                  return null;
                },
              }}
            />
          )}
        </View>

        <Modal animationType="slide" transparent visible={openChartApi} onRequestClose={() => setOpenChartApi(false)}>
          <TouchableOpacity style={st.chooseModalContainer} onPress={() => setOpenChartApi(false)}>
            <View style={st.chooseModalContent}>
              <Text style={st.chooseModalTitle}>Select Assets Pair</Text>
              <FlatList data={CHART_API} renderItem={renderAssetPairItem} keyExtractor={(item) => item.id.toString()} />
            </View>
          </TouchableOpacity>
        </Modal>
      </ScrollView>
    </View>
  );
};

const GridItem = ({ st, label, val, sub, subCol, isNeg }) => (
  <View style={st.gridCell}>
    <Text style={st.gridLbl}>{label}</Text>
    <Text style={[st.gridVal, isNeg && { color: RED }]}>{val}</Text>
    <Text style={[st.gridSub, { color: subCol }]}>{sub}</Text>
  </View>
);

const getStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.bg
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  actRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: hp(1.4),
    width: wp(85)
  },
  actRowIOS: {
    flexDirection: "row",
    gap: 10,
    marginTop: hp(1.4),
    width: wp(84)
  },
  actTitle: {
    color: "#FFF",
    fontSize: Platform.OS==="android"?15:12,
    fontWeight: "bold"
  },
  actSub: {
    color: "rgba(255,255,255,0.6)",
    fontSize: Platform.OS==="android"?10:9
  },
  actSmall: {
    flex: 1,
    backgroundColor: colors.dark.cardBg,
    borderRadius: 18,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: "row",
    borderWidth: 0.8,
    borderColor: theme.inactiveTx,
  },
  actSmallIOS: {
    flex: 1,
    backgroundColor: colors.dark.cardBg,
    borderRadius: 18,
    paddingVertical:hp(1.3),
    paddingHorizontal:wp(2.3),
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: "row",
    borderWidth: 0.8,
    borderColor: theme.inactiveTx,
  },
  statsRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    marginTop: -4,
    gap: 8
  },
  statCard: {
    width: wp(25),
    flex: 1,
    backgroundColor: theme.cardBg,
    borderRadius: 16,
    padding: 10,
    marginRight: wp(0.2)
  },
  statIconBg: {
    width: 30,
    height: 30,
    borderRadius: 15,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 8
  },
  statLbl: {
    color: theme.cardSubTx,
    fontSize: 11,
    marginBottom: 2
  },
  statVal: {
    color: theme.headingTx,
    fontSize: 13,
    fontWeight: "bold"
  },
  statBar: {
    height: 3,
    width: 18,
    borderRadius: 2,
    marginTop: 10
  },
  sec: {
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: theme.cardBg,
    borderRadius: 24,
    padding: 20
  },
  secTitle: {
    color: theme.headingTx,
    fontSize: 19,
    fontWeight: "bold"
  },
  pnlHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 15
  },
  dropChip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.03)",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4
  },
  dropChipTx: {
    color: theme.cardSubTx,
    fontSize: 12,
    marginRight: 4
  },
  pnlLabel: {
    color: theme.cardSubTx,
    fontSize: 12
  },
  pnlBigVal: {
    fontSize: 26,
    fontWeight: "bold",
    marginTop: 4
  },
  pnlGrid: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderLeftWidth: 1,
    borderLeftColor: theme.smallCardBorderColor,
    paddingLeft: 10
  },
  gridCell: {
    width: '50%',
    padding: 6
  },
  gridLbl: {
    color: theme.cardSubTx,
    fontSize: 10
  },
  gridVal: {
    color: theme.headingTx,
    fontSize: 15,
    fontWeight: "bold",
    marginTop: 2
  },
  gridSub: {
    fontSize: 10,
    marginTop: 2
  },
  toolRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.smallCardBorderColor
  },
  toolDot: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center"
  },
  toolName: {
    color: theme.headingTx,
    fontSize: 14,
    fontWeight: "600"
  },
  toolSub: {
    color: theme.cardSubTx,
    fontSize: 11,
    marginTop: 2
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    marginTop: hp(3),
    marginHorizontal: 16
  },

  logoCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center'
  },
  logoInner: {
    width: 14,
    height: 2,
    backgroundColor: '#FFF',
    transform: [{ rotate: '-45deg' }]
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: 'bold',
    marginLeft: 10
  },
  headerIcons: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  iconButton: {
    marginLeft: 15,
    position: 'relative'
  },
  emojiIcon: { fontSize: 18 },
  notificationDot: {
    position: 'absolute',
    right: -2,
    top: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#7C3AED',
    borderWidth: 1.5,
    borderColor: theme.bg
  },
  profileCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#1F2937',
    justifyContent: 'center',
    alignItems: 'center'
  },
  portfolioCard: {
    paddingHorizontal:20,
    paddingVertical:12,
    width:wp(93),
    borderRadius: 24,
    marginBottom:  20,
    overflow: 'hidden',
    marginHorizontal: 16,
    marginTop: 16
  },
  portfolioCardIos: {
    width: wp(100),
    height: 270,
    paddingVertical: 20,
    paddingHorizontal: 15,
    borderRadius: 24,
    marginBottom: 1,
    overflow: 'hidden',
    marginTop: hp(4),
  },
  label: {
    color: '#94A3B8',
    fontSize: 13
  },
  balance: {
    color: '#FFF',
    fontSize: 34,
    fontWeight: 'bold',
  },
  percentage: {
    color: '#10B981',
    fontSize: 15,
    fontWeight: '600'
  },
  subLabel: {
    color: '#94A3B8',
    fontWeight: 'normal'
  },
  walletSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    marginTop: 15,
    alignSelf: 'flex-start',
    borderWidth:0.9,
    maxWidth: wp(85),
  },
  walletKeyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    flexGrow: 0,
  },
  walletKeyScroll: {
    width: wp(53),
    flexGrow: 0,
  },
  copyBtn: {
    flexShrink: 0,
    zIndex: 10,
  },
  walletText: {
    color: '#FFF',
    marginRight: 6,
    fontSize: 11
  },
  feeBadge: {
    position: 'absolute',
    right: Platform.OS==="android"?20:50,
    top: 20,
    padding: 8,
    borderRadius: 12,
    borderWidth: 0.8,
  },
  feeText: {
    color: '#94A3B8',
    fontSize: 9
  },
  feeValue: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: 'bold'
  },
  abstractCircle: {
    position: 'absolute',
    right: -40,
    bottom: -40,
    width: 180,
    height: 180,
    borderRadius: 90,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)'
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center'
  },

  chartSec: {
    marginHorizontal: 16,
    marginTop: 6,
    backgroundColor: theme.cardBg,
    borderRadius: 24,
    paddingHorizontal:16,
    paddingVertical:11
  },
  chartTopCon: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 4,
    marginBottom: 5
  },
  priceText: {
    fontSize: 19,
    fontWeight: "600",
    color: theme.headingTx
  },
  priceTime: {
    fontSize: 12,
    color: theme.cardSubTx
  },
  tradeButton: {
    backgroundColor: theme.bg,
    paddingVertical: hp(0.8),
    paddingHorizontal: wp(3),
    maxWidth: wp(50),
    alignItems: "center",
    borderRadius: hp(1.6),
    flexDirection: "row",
    justifyContent: "center",
  },
  tradeButtonText: {
    fontSize: 13,
    color: theme.headingTx,
    fontWeight: "500"
  },
  chooseModalContainer: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.5)"
  },
  chooseModalContent: {
    backgroundColor: theme.cardBg,
    padding: 20,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    width: "100%",
    maxHeight: "80%",
    borderTopColor: theme.smallCardBorderColor,
    borderWidth: 1,
  },
  chooseModalTitle: {
    fontSize: 20,
    color: theme.headingTx,
    fontWeight: "bold",
    marginBottom: hp(1.5)
  },
  chooseItemContainer: {
    marginVertical: 3,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingVertical: hp(1),
    borderRadius: 12,
    backgroundColor: theme.bg,
  },
  chooseItemText: {
    fontSize: 16,
    color: theme.headingTx,
    fontWeight: "600"
  },
  secPnl: {
    marginHorizontal: 16,
    marginTop: hp(-1),
    backgroundColor: theme.cardBg,
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 6,
  },
  secMoreOp: {
    marginHorizontal: 16,
    marginTop: 6,
    backgroundColor: theme.cardBg,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  secTitle: {
    color: theme.headingTx,
    fontSize: 17,
    fontWeight: "bold",
    marginBottom: 10,
  },
  moreRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 8,
  },
  moreOpTile: {
    flex: 1,
    backgroundColor: theme.bg,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: Platform.OS==="android"?10:2,
    alignItems: "center",
    minHeight: 72,
  },
  moreOpWideTile: {
    flex: 2,
    backgroundColor: theme.bg,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
  },
  moreOpIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 7,
  },
  moreOpLabel: {
    color: theme.headingTx,
    fontSize: 10,
    fontWeight: "700",
    lineHeight: 14,
    textAlign: "center",
  },
  ImportBage: {
    flexShrink: 0,
    zIndex: 10,
    paddingHorizontal: 15,
    paddingVertical:hp(0.4),
    borderRadius: 12,
    borderWidth: 1,
    marginLeft:wp(1)
  },
});