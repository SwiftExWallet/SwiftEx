import React from 'react';
import {View, Text, TouchableOpacity} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {Screen, Header, Card, Button, TokenIcon, InfoRow} from '../components/ui';
import EmptyState from '../components/EmptyState';
import {useVaultStore, getVault} from '../store';
import {useVaultColors, makeStyles, spacing, font, radius} from '../theme';
import {fmt, tiny, pct, apyText} from '../utils';

export default function PositionScreen({navigation, route}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const {positions, status} = useVaultStore();
  const id = route && route.params ? route.params.positionId : undefined;
  const position = positions.find(x => x.id === id) || (id ? null : positions[0]);

  if (!position) {
    return (
      <Screen header={<Header title="Your deposit" onBack={() => navigation.goBack()} />}>
        <EmptyState
          icon="layers-outline"
          title={status === 'loading' ? 'Loading…' : 'Nothing deposited here'}
          message={status === 'loading' ? 'Fetching your balance from Stellar.' : 'Deposit to start earning.'}
          actionLabel="Back to Earn"
          onAction={() => navigation.navigate('EarnHome')}
        />
      </Screen>
    );
  }

  const vault = getVault(position.vaultId);
  const value = position.value;
  const known = position.earnings != null && position.principal != null;
  const gainPct = known && position.principal > 0 ? (position.earnings / position.principal) * 100 : 0;
  const dec = value < 10 ? 4 : 2;

  return (
    <Screen
      header={<Header title={`Your ${vault.symbol}`} onBack={() => navigation.goBack()} />}
      footer={
        <View style={styles.actions}>
          <Button
            label="Add more"
            icon="add"
            style={styles.flex}
            onPress={() => navigation.navigate('EarnDeposit', {vaultId: vault.id})}
          />
          <View style={styles.gap} />
          <Button
            label="Withdraw"
            variant="outline"
            style={styles.flex}
            onPress={() => navigation.navigate('Withdraw', {positionId: position.id})}
          />
        </View>
      }>
      <Card style={styles.valueCard}>
        <View style={styles.row}>
          <TokenIcon symbol={vault.symbol} name={vault.name} size={36} />
          <Text style={styles.label}>Current value</Text>
        </View>
        <Text style={styles.value}>
          {fmt(value, dec)} <Text style={styles.valueSym}>{vault.symbol}</Text>
        </Text>
        {known ? (
          <Text style={[styles.gain, {color: colors.success}]}>
            {tiny(position.earnings)} {vault.symbol} earned ({pct(gainPct)})
          </Text>
        ) : (
          <Text style={styles.label}>Earnings will show once your history loads.</Text>
        )}
      </Card>

      <Card style={styles.mt12}>
        <InfoRow
          label="You deposited"
          value={position.principal != null ? `${fmt(position.principal, dec)} ${vault.symbol}` : '—'}
        />
        <InfoRow label="Yearly return" value={apyText(vault)} valueColor={colors.success} />
        <InfoRow label="Earning since" value={position.depositedOn || '—'} />
        <InfoRow label="Lock-in" value="None, withdraw anytime" />
      </Card>

      <TouchableOpacity style={styles.link} onPress={() => navigation.navigate('EarnDetail', {vaultId: vault.id})}>
        <Text style={styles.linkText}>Pool details</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
      </TouchableOpacity>
    </Screen>
  );
}

const useStyles = makeStyles(colors => ({
  flex: {flex: 1},
  gap: {width: spacing.md},
  actions: {flexDirection: 'row'},
  row: {flexDirection: 'row', alignItems: 'center'},
  mt12: {marginTop: spacing.md},
  valueCard: {marginTop: 14},
  label: {color: colors.textSecondary, fontSize: 14, marginLeft: spacing.sm},
  value: {color: colors.text, fontSize: 30, fontWeight: '800', marginTop: spacing.md},
  valueSym: {fontSize: font.md, color: colors.textSecondary, fontWeight: '600'},
  gain: {fontSize: font.sm, fontWeight: '600', marginTop: 4},
  link: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.lg},
  linkText: {color: colors.textMuted, fontSize: font.sm, marginRight: 2},
}));
