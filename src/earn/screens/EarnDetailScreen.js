import React, {useState} from 'react';
import {View, Text, TouchableOpacity, Linking} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import Clipboard from '@react-native-clipboard/clipboard';
import {Screen, Header, Button, TokenIcon, Skeleton} from '../components/ui';
import Sparkline from '../components/Sparkline';
import {useSharePriceHistory, buildSeries} from '../history';
import {getVault, useVaultStore} from '../store';
import {getExplorerContractUrl} from '../config';
import {useVaultColors, makeStyles, spacing, font, radius} from '../theme';
import {compactUsd, fmt, shortHash, apyText} from '../utils';

export default function EarnDetailScreen({navigation, route}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const {address} = useVaultStore();
  const vault = getVault(route && route.params ? route.params.vaultId : undefined);

  if (!vault) {
    return <Screen header={<Header title="Pool details" onBack={() => navigation.goBack()} />} />;
  }

  const cfg = vault.config;
  const lentPct = vault.tvlUnits > 0 ? (vault.invested / vault.tvlUnits) * 100 : 0;
  const total =
    vault.live && vault.tvl != null ? compactUsd(vault.tvl) : vault.live ? `${fmt(vault.tvlUnits)} ${vault.symbol}` : '—';
  const fee = vault.feeBps ? `${(vault.feeBps / 100).toFixed(vault.feeBps % 100 ? 2 : 0)}% of earnings` : 'None';

  return (
    <Screen
      header={<Header title="Pool details" onBack={() => navigation.goBack()} />}
      footer={
        <Button
          label={address ? `Deposit ${vault.symbol}` : 'Stellar wallet required'}
          disabled={!address || !vault.live}
          onPress={() => navigation.navigate('EarnDeposit', {vaultId: vault.id})}
        />
      }>
      <View style={styles.hero}>
        <TokenIcon symbol={vault.symbol} name={vault.name} size={52} />
        <View style={styles.heroMid}>
          <Text style={styles.heroTitle}>{vault.name}</Text>
          <Text style={styles.sub}>
            Lends {vault.symbol} on {vault.protocol} · Stellar
          </Text>
        </View>
      </View>

      <View style={styles.grid}>
        <Stat label="APY (live)" value={apyText(vault)} big color={colors.success} />
        <Stat label="Total deposited" value={total} big />
        <Stat label="Lock-in" value="None" />
        <Stat label="Performance fee" value={fee} />
      </View>

      <Performance vault={vault} />

      <Text style={styles.h2}>How it works</Text>
      <Step n={1} text={`You deposit ${vault.symbol} and get pool shares.`} />
      <Step n={2} text={`The pool lends it on ${vault.protocol} and collects interest. Earnings add up on their own.`} />
      <Step n={3} text={`Withdraw anytime. You get your ${vault.symbol} plus what it earned.`} />

      <Text style={styles.h2}>Where the money is</Text>
      <View style={styles.card}>
        <View style={styles.between}>
          <Text style={styles.label}>Lent out</Text>
          <Text style={styles.value}>{vault.live ? `${lentPct.toFixed(0)}%` : '—'}</Text>
        </View>
        <View style={styles.bar}>
          <View style={[styles.barFill, {width: `${Math.max(0, Math.min(100, lentPct))}%`}]} />
        </View>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <Text style={styles.smallLabel}>Earning on {vault.protocol.replace(' Protocol', '')}</Text>
            <Text style={styles.value}>
              {fmt(vault.invested)} {vault.symbol}
            </Text>
          </View>
          <View style={styles.flex}>
            <Text style={styles.smallLabel}>Waiting in pool</Text>
            <Text style={styles.value}>
              {fmt(vault.idle)} {vault.symbol}
            </Text>
          </View>
        </View>
      </View>

      <Text style={styles.h2}>On-chain contracts</Text>
      <View style={[styles.card, styles.cardFlush]}>
        <AddressRow label="Vault" address={cfg.vaultAddress} />
        <AddressRow label="Strategy" address={cfg.strategyAddress} />
        <AddressRow label={`${vault.symbol} token`} address={cfg.underlyingAsset.contractId} />
        <TouchableOpacity
          style={styles.explorer}
          onPress={() => Linking.openURL(getExplorerContractUrl(cfg.vaultAddress))}
          accessibilityRole="link">
          <Text style={styles.explorerText}>View on Stellar Expert</Text>
          <Ionicons name="open-outline" size={14} color={colors.accentText} />
        </TouchableOpacity>
      </View>
    </Screen>
  );
}

const PERIODS = [
  {key: '24H', ms: 24 * 3600 * 1000},
  {key: '3D', ms: 3 * 24 * 3600 * 1000},
  {key: '7D', ms: 7 * 24 * 3600 * 1000},
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');
// Same "02 Dec" date style as the P&L chart; the tooltip adds the time.
const fmtDate = (ts, axis) => {
  if (!ts) return '—';
  const d = new Date(ts);
  const day = `${pad(d.getDate())} ${MONTHS[d.getMonth()]}`;
  return axis ? day : `${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function Performance({vault}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const [period, setPeriod] = useState('7D');
  const [width, setWidth] = useState(0);
  const {status, points} = useSharePriceHistory(vault);
  const per = PERIODS.find(p => p.key === period);
  const series = status === 'ready' && vault.live ? buildSeries(points, vault.sharePrice, per.ms) : null;
  const change = series && series.first > 0 ? (series.last / series.first - 1) * 100 : 0;
  const dates = series ? series.data.map((_, i) => series.start + ((series.end - series.start) * i) / (series.data.length - 1)) : [];
  const up = change >= 0;

  return (
    <>
      <View style={[styles.between, styles.h2Row]}>
        <Text style={[styles.h2, styles.h2Inline]}>Performance</Text>
        <View style={styles.seg} accessibilityRole="radiogroup">
          {PERIODS.map(p => {
            const on = p.key === period;
            return (
              <TouchableOpacity
                key={p.key}
                onPress={() => setPeriod(p.key)}
                accessibilityRole="radio"
                accessibilityState={{selected: on}}
                style={[styles.segBtn, on && styles.segBtnOn]}>
                <Text style={[styles.segText, on && styles.segTextOn]}>{p.key}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View style={styles.card}>
        <View style={[styles.between, styles.alignEnd]}>
          <View>
            <Text style={styles.smallLabel}>Value of 1 share</Text>
            <Text style={styles.perfValue}>
              {vault.sharePrice.toFixed(6)} {vault.symbol}
            </Text>
          </View>
          {series ? (
            <Text style={[styles.perfChange, {color: up ? colors.success : colors.danger}]}>
              {up ? '+' : ''}
              {change.toFixed(3)}%
            </Text>
          ) : null}
        </View>

        <View style={styles.chart} onLayout={e => setWidth(Math.floor(e.nativeEvent.layout.width))}>
          {status === 'loading' ? (
            <Skeleton height={110} />
          ) : !series ? (
            <View style={styles.chartEmpty}>
              <Ionicons name="pulse-outline" size={18} color={colors.textMuted} />
              <Text style={styles.chartEmptyText}>
                {status === 'error' ? "Couldn't load on-chain history." : 'No on-chain activity in this period yet.'}
              </Text>
            </View>
          ) : width > 0 ? (
            <Sparkline
              key={period}
              data={series.data}
              dates={dates}
              width={width}
              height={110}
              color={up ? colors.success : colors.danger}
              formatValue={v => `${v.toFixed(6)} ${vault.symbol}`}
              formatAxis={v => v.toFixed(5)}
              formatDate={fmtDate}
              labelColor={colors.textMuted}
              tooltipBg={colors.surfaceAlt}
              gridColor={colors.text}
              dotStroke={colors.surface}
            />
          ) : null}
        </View>
        <Text style={styles.note}>
          Touch the chart to see a point. Share value goes up as the pool earns. Your balance = your shares × this value.
        </Text>
      </View>
    </>
  );
}

function Stat({label, value, big, color}) {
  const styles = useStyles();
  return (
    <View style={styles.statCell}>
      <View style={styles.stat}>
        <Text style={styles.smallLabel}>{label}</Text>
        <Text style={[big ? styles.statBig : styles.statValue, color && {color}]} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
      </View>
    </View>
  );
}

function Step({n, text}) {
  const styles = useStyles();
  return (
    <View style={styles.step}>
      <View style={styles.stepNum}>
        <Text style={styles.stepNumText}>{n}</Text>
      </View>
      <Text style={styles.stepText}>{text}</Text>
    </View>
  );
}

export function AddressRow({label, address}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.addrRow}>
      <Text style={styles.addrLabel}>{label}</Text>
      <Text style={styles.addr}>{shortHash(address) || '—'}</Text>
      <TouchableOpacity
        style={styles.copyBtn}
        accessibilityLabel={`Copy ${label} address`}
        disabled={!address}
        onPress={() => {
          Clipboard.setString(address);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}>
        <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={copied ? colors.success : colors.textSecondary} />
      </TouchableOpacity>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  flex: {flex: 1},
  between: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  alignEnd: {alignItems: 'flex-end'},
  hero: {flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm, paddingHorizontal: 7},
  heroMid: {flex: 1, marginLeft: 14},
  heroTitle: {color: colors.text, fontSize: 18, fontWeight: '700'},
  sub: {color: colors.textMuted, fontSize: 13, marginTop: 4},

  grid: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, marginHorizontal: -4},
  statCell: {width: '50%', padding: 4},
  stat: {flex: 1, padding: 16, borderRadius: 16, backgroundColor: colors.surface},
  smallLabel: {color: colors.textSecondary, fontSize: 13, fontWeight: '500'},
  statBig: {color: colors.text, fontSize: 24, fontWeight: '800', marginTop: 4},
  statValue: {color: colors.text, fontSize: 15, fontWeight: '600', marginTop: 6},

  h2Row: {marginTop: 20, marginBottom: 10, paddingLeft: 7},
  h2: {color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 20, marginBottom: 10, paddingHorizontal: 7},
  h2Inline: {marginTop: 0, marginBottom: 0, paddingHorizontal: 0},
  seg: {flexDirection: 'row', padding: 3, borderRadius: 10, backgroundColor: colors.surface},
  segBtn: {height: 30, paddingHorizontal: 10, borderRadius: 8, alignItems: 'center', justifyContent: 'center'},
  segBtnOn: {backgroundColor: colors.primary},
  segText: {color: colors.textSecondary, fontSize: 12, fontWeight: '600'},
  segTextOn: {color: colors.onPrimary},

  card: {padding: 16, borderRadius: 16, backgroundColor: colors.surface},
  cardFlush: {paddingVertical: 4, paddingRight: 4},
  perfValue: {color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 3},
  perfChange: {fontSize: 15, fontWeight: '700'},
  chart: {marginTop: spacing.md, minHeight: 115},
  chartEmpty: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl},
  chartEmptyText: {color: colors.textSecondary, fontSize: 13, marginLeft: spacing.sm},
  note: {color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm},

  step: {flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12, paddingHorizontal: 7},
  stepNum: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: {color: colors.accentText, fontSize: 13, fontWeight: '700'},
  stepText: {flex: 1, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginLeft: 12, paddingTop: 4},

  label: {color: colors.textSecondary, fontSize: font.md},
  value: {color: colors.text, fontSize: 15, fontWeight: '600', marginTop: 4},
  bar: {height: 8, borderRadius: 4, backgroundColor: colors.elevated, marginTop: spacing.md, overflow: 'hidden'},
  barFill: {height: 8, borderRadius: 4, backgroundColor: colors.primary},
  pair: {flexDirection: 'row', marginTop: 14},

  addrRow: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.border, minHeight: 48},
  addrLabel: {flex: 1, color: colors.textSecondary, fontSize: font.md},
  addr: {color: colors.text, fontSize: font.md, fontWeight: '600'},
  copyBtn: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
  explorer: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 48},
  explorerText: {color: colors.accentText, fontSize: font.md, fontWeight: '600', marginRight: 6},
}));
