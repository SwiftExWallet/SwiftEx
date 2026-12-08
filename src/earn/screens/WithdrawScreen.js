import React, {useState} from 'react';
import {View, Text} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {Screen, Header, Button, TokenIcon} from '../components/ui';
import {BigAmount, QuickChips, Row} from '../components/AmountEntry';
import EmptyState from '../components/EmptyState';
import {useVaultStore, getVault} from '../store';
import {buildWithdraw, parseUnits, toNumber, humanError} from '../service';
import useQuote from '../useQuote';
import {useVaultColors, makeStyles, spacing, radius} from '../theme';
import {fmt, tiny} from '../utils';

// One screen for the whole withdrawal: amount, what you get back, confirm.
export default function WithdrawScreen({navigation, route}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const {positions, address} = useVaultStore();
  const id = route && route.params ? route.params.positionId : undefined;
  const position = positions.find(x => x.id === id);
  const [amount, setAmount] = useState('');

  const vault = getVault(position ? position.vaultId : id);
  const available = position ? position.value : 0;
  const dec = 4;
  const num = parseFloat(amount) || 0;
  const inputError = num > available + 1e-6 ? 'More than you have in Earn' : null;
  const all = num > 0 && num >= available - 1e-6;
  const valid = !!position && num > 0 && !inputError;

  const {quote, error, loading} = useQuote(valid ? `${vault.id}|${address}|${amount}|${all}` : null, () =>
    buildWithdraw(vault.config, address, parseUnits(amount), {all}),
  );
  const quoteError = error ? humanError(error, 'withdraw', vault.symbol) : null;

  if (!position) {
    return (
      <Screen header={<Header title="Withdraw" onBack={() => navigation.goBack()} />}>
        <EmptyState
          icon="alert-circle-outline"
          tone="danger"
          title="Nothing to withdraw"
          message="You have no funds in this Earn pool."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </Screen>
    );
  }

  const receive = quote ? toNumber(quote.expectedAssets) : num;

  const onWithdraw = () =>
    navigation.push('TransactionStatus', {mode: 'withdraw', vaultId: vault.id, amount, all, prebuilt: quote});

  return (
    <Screen
      keyboard
      header={<Header title={`Withdraw ${vault.symbol}`} onBack={() => navigation.goBack()} />}
      footer={
        <Button
          label={valid ? `Withdraw ${fmt(num, dec)} ${vault.symbol}` : 'Enter an amount'}
          icon={valid ? 'lock-closed-outline' : undefined}
          disabled={!valid || !!quoteError}
          onPress={onWithdraw}
        />
      }>
      <View style={styles.held}>
        <TokenIcon symbol={vault.symbol} name={vault.name} size={40} />
        <View style={styles.heldMid}>
          <Text style={styles.heldLabel}>In Earn</Text>
          <Text style={styles.heldValue}>
            {fmt(available, dec)} {vault.symbol}
          </Text>
        </View>
        {position.earnings != null ? (
          <View style={styles.pill}>
            <Text style={styles.pillText}>{tiny(position.earnings)} earned</Text>
          </View>
        ) : null}
      </View>

      <BigAmount label="You withdraw" value={amount} onChange={setAmount} symbol={vault.symbol} error={inputError} />

      <QuickChips max={available} value={amount} onChange={setAmount} lastLabel="All" />

      <View style={styles.card}>
        <Row
          label="You get back"
          strong
          value={valid ? `≈ ${fmt(receive, dec)} ${vault.symbol}${loading ? '…' : ''}` : '—'}
        />
        <View style={styles.divider} />
        <Row label="Left in Earn" value={`${fmt(Math.max(0, available - num), dec)} ${vault.symbol}`} />
        <Row label="Goes to" value="Your Stellar wallet" />
      </View>

      {all ? (
        <View style={styles.warn}>
          <Ionicons name="information-circle-outline" size={18} color={colors.warning} />
          <Text style={styles.warnText}>This takes out everything. You will stop earning on {vault.symbol}.</Text>
        </View>
      ) : null}

      {quoteError ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle" size={16} color={colors.danger} />
          <Text style={styles.errorText}>{quoteError}</Text>
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles(colors => ({
  held: {flexDirection: 'row', alignItems: 'center', marginTop: 14, padding: 16, borderRadius: 16, backgroundColor: colors.surface},
  heldMid: {flex: 1, marginLeft: spacing.md},
  heldLabel: {color: colors.textSecondary, fontSize: 14},
  heldValue: {color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 4},
  pill: {paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.successSoft},
  pillText: {color: colors.success, fontSize: 13, fontWeight: '600'},
  // Perps card: 16 radius, 16 padding, cardBg, no border
  card: {marginTop: 14, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, backgroundColor: colors.surface},
  divider: {height: 1, backgroundColor: colors.border, marginVertical: 4},
  warn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: colors.warningSoft,
  },
  warnText: {color: colors.warning, fontSize: 13, lineHeight: 19, marginLeft: 10, flex: 1},
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: 12,
    backgroundColor: colors.dangerSoft,
  },
  errorText: {color: colors.danger, fontSize: 13, marginLeft: 6, flex: 1},
}));
