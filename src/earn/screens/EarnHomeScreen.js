import React from 'react';
import {View, Text, TouchableOpacity, Platform} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {Screen, TokenIcon, SkeletonRows} from '../components/ui';
import EmptyState from '../components/EmptyState';
import {useVaultStore} from '../store';
import {useVaultColors, makeStyles} from '../theme';
import {fmt, usd, tiny, apyText} from '../utils';

// Sizes and spacing follow the Perps tab (perps/screens/PerpsHome.js, perps/components/TradingCard.js)
// so Earn looks like part of the same app: 24px title at 19px inset, 12px card margins,
// 16px card radius/padding, 30px balance, 13px stat line, 16px/12px list rows.
export default function EarnHomeScreen({navigation}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const {status, error, vaults, positions, activity, address, refresh, network} = useVaultStore();
  const loading = status === 'loading';

  const header = (
    <View style={styles.titleRow}>
      <Text style={styles.title} accessibilityRole="header">
        Earn
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Refresh"
        onPress={refresh}
        hitSlop={{top: 8, bottom: 8, left: 8, right: 8}}
        style={styles.menuBtn}>
        <Ionicons name="refresh-outline" size={22} color={colors.text} />
      </TouchableOpacity>
    </View>
  );

  if (!vaults.length) {
    return (
      <Screen header={header} contentStyle={styles.content}>
        <EmptyState
          icon="time-outline"
          title="Earn is coming soon"
          message={`No Earn pools are live on Stellar ${network === 'testnet' ? 'Testnet' : 'Mainnet'} yet.`}
        />
      </Screen>
    );
  }

  const byVault = Object.fromEntries(positions.map(p => [p.vaultId, p]));

  const renderPools = () => {
    if (loading) return <SkeletonRows count={2} />;
    if (status === 'error') {
      return (
        <EmptyState
          icon="alert-circle-outline"
          tone="danger"
          title="Earn unavailable"
          message={error || "We couldn't reach Earn. Check your connection and try again."}
          actionLabel="Try again"
          actionVariant="danger"
          onAction={refresh}
        />
      );
    }
    return vaults.map(v => (
      <PoolCard
        key={v.id}
        vault={v}
        position={byVault[v.id]}
        hasWallet={!!address}
        onAdd={() => navigation.navigate('EarnDeposit', {vaultId: v.id})}
        onWithdraw={() => navigation.navigate('Withdraw', {positionId: v.id})}
        onOpen={() =>
          byVault[v.id]
            ? navigation.navigate('Position', {positionId: v.id})
            : navigation.navigate('EarnDetail', {vaultId: v.id})
        }
      />
    ));
  };

  return (
    <Screen header={header} contentStyle={styles.content}>
      <Summary positions={positions} vaults={vaults} loading={loading} hasWallet={!!address} />

      <Text style={styles.section}>{positions.length ? 'Your pools' : 'Pools'}</Text>
      {renderPools()}

      {activity.length ? (
        <TouchableOpacity
          style={styles.historyRow}
          onPress={() => navigation.navigate('TradeHistory')}
          accessibilityRole="button"
          activeOpacity={0.7}>
          <Ionicons name="time-outline" size={20} color={colors.text} />
          <Text style={styles.historyTxt}>Activity</Text>
          <Text style={styles.historySub} numberOfLines={1}>
            Deposits and withdrawals
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </TouchableOpacity>
      ) : null}
    </Screen>
  );
}

// Same card as the Perps balance: label, 30px total, one stat line.
// USD only when every live price is known; otherwise per token, never a made-up rate.
function Summary({positions, vaults, loading, hasWallet}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const vaultOf = id => vaults.find(v => v.id === id) || {};
  const priced = positions.every(p => vaultOf(p.vaultId).price != null);
  const earningsKnown = positions.every(p => p.earnings != null);
  const sumUsd = key => positions.reduce((s, p) => s + p[key] * vaultOf(p.vaultId).price, 0);

  let earned = null;
  if (positions.length && earningsKnown) {
    if (priced) {
      const e = sumUsd('earnings');
      earned = e <= 0 ? '$0.00' : e < 0.0001 ? '< $0.0001' : `+${usd(e, e < 1 ? 4 : 2)}`;
    } else {
      earned = positions.map(p => `${tiny(p.earnings)} ${vaultOf(p.vaultId).symbol}`).join(' · ');
    }
  }

  const tokens = positions.map(p => `${fmt(p.value, p.value < 10 ? 4 : 2)} ${vaultOf(p.vaultId).symbol}`).join(' + ');

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Total in Earn</Text>
      {loading ? (
        <Text style={styles.balance}>—</Text>
      ) : !positions.length ? (
        <Text style={styles.balance}>$0.00</Text>
      ) : priced ? (
        <Text style={styles.balance}>{usd(sumUsd('value'))}</Text>
      ) : (
        <Text style={styles.balanceTokens} numberOfLines={2} adjustsFontSizeToFit>
          {tokens}
        </Text>
      )}
      <View style={styles.statLine}>
        <Text style={styles.statTxt}>
          {!hasWallet
            ? 'Stellar wallet required'
            : positions.length
            ? `${positions.length} pool${positions.length === 1 ? '' : 's'} · withdraw anytime`
            : 'Put idle crypto to work'}
        </Text>
        {earned ? <Text style={[styles.statTxt, {color: colors.success}]}>Earned {earned}</Text> : null}
      </View>
    </View>
  );
}

function PoolCard({vault, position, hasWallet, onAdd, onWithdraw, onOpen}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const dec = position && position.value < 10 ? 4 : 2;
  const canAdd = hasWallet && vault.live;
  return (
    <View style={styles.row}>
      <TouchableOpacity activeOpacity={0.8} onPress={onOpen} style={styles.rowTop} accessibilityRole="button">
        <TokenIcon symbol={vault.symbol} name={vault.name} size={36} />
        <View style={styles.nameCol}>
          <Text style={styles.symbol}>{vault.symbol}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {vault.name}
          </Text>
        </View>
        <View style={styles.priceCol}>
          <Text style={[styles.price, {color: colors.success}]}>{apyText(vault)}</Text>
          <Text style={styles.change}>APY</Text>
        </View>
      </TouchableOpacity>

      {position ? (
        <View style={styles.statLine}>
          <Text style={styles.statTxt}>
            Deposited {fmt(position.value, dec)} {vault.symbol}
          </Text>
          <Text style={[styles.statTxt, {color: position.earnings != null ? colors.success : colors.textSecondary}]}>
            Earned {position.earnings != null ? tiny(position.earnings) : '—'}
          </Text>
        </View>
      ) : null}

      <View style={styles.btnRow}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{disabled: !canAdd}}
          disabled={!canAdd}
          onPress={onAdd}
          style={[styles.fundBtn, {opacity: canAdd ? 1 : 0.45}, !position && styles.fundBtnLast]}>
          <Text style={styles.btnTxt}>{position ? 'Add' : hasWallet ? `Earn on ${vault.symbol}` : 'Stellar wallet required'}</Text>
        </TouchableOpacity>
        {position ? (
          <TouchableOpacity accessibilityRole="button" onPress={onWithdraw} style={[styles.fundBtn, styles.fundBtnLast]}>
            <Text style={styles.btnTxt}>Withdraw</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  // Perps: container paddingTop, titleRow + title (PerpsHome.js)
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 12,
    paddingTop: Platform.OS === 'ios' ? 8 : 4,
    paddingBottom: 4,
  },
  title: {color: colors.text, fontSize: 24, fontWeight: '700', paddingHorizontal: 19},
  menuBtn: {padding: 6},
  content: {paddingHorizontal: 12},

  // Perps: TradingCard card / label / balance / statLine / btnRow / fundBtn / btnTxt
  card: {marginTop: 14, borderRadius: 16, padding: 16, backgroundColor: colors.surface},
  label: {color: colors.textSecondary, fontSize: 14},
  balance: {color: colors.text, fontSize: 30, fontWeight: '800', marginTop: 4},
  balanceTokens: {color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 4},
  statLine: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 4},
  statTxt: {color: colors.textSecondary, fontSize: 13, fontWeight: '500'},
  btnRow: {flexDirection: 'row', marginTop: 14},
  fundBtn: {flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 12, marginRight: 8, backgroundColor: colors.primary},
  fundBtnLast: {marginRight: 0},
  btnTxt: {color: '#FFFFFF', fontSize: 15, fontWeight: '600'},

  section: {color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 20, marginBottom: 10, paddingHorizontal: 7},

  // Perps: market row (row / nameCol / symbol / vol / priceCol / price / change)
  row: {marginBottom: 8, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: colors.surface},
  rowTop: {flexDirection: 'row', alignItems: 'center'},
  nameCol: {flex: 1, marginLeft: 12},
  symbol: {color: colors.text, fontSize: 16, fontWeight: '700'},
  sub: {color: colors.textSecondary, fontSize: 12, marginTop: 3},
  priceCol: {alignItems: 'flex-end'},
  price: {fontSize: 15, fontWeight: '600'},
  change: {color: colors.textSecondary, fontSize: 13, marginTop: 3, fontWeight: '600'},

  // Perps: historyRow / historyTxt / historySub
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 2,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  historyTxt: {color: colors.text, fontSize: 15, fontWeight: '700', marginLeft: 10},
  historySub: {flex: 1, color: colors.textSecondary, fontSize: 12, marginLeft: 8},
}));
