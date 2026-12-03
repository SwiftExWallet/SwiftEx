import React, {useState} from 'react';
import {View, Text} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {Screen, Header, Button} from '../components/ui';
import {BigAmount, QuickChips, Row} from '../components/AmountEntry';
import {getVault, useVaultStore} from '../store';
import {buildDeposit, parseUnits, humanError} from '../service';
import useQuote from '../useQuote';
import {useVaultColors, makeStyles, spacing, radius} from '../theme';
import {fmt, usd, apyText} from '../utils';

// Real estimate from the live APY. Tiny amounts show "< 0.0001" instead of "+0.0000".
const earnText = (n, symbol) =>
  n <= 0 ? `0 ${symbol}` : n < 0.0001 ? `< 0.0001 ${symbol}` : `+${fmt(n, n < 1 ? 4 : 2)} ${symbol}`;

// One screen for the whole deposit: amount, what you earn, confirm.
// The transaction is built in the background while typing, so there is no separate review step.
export default function EarnDepositScreen({navigation, route}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const vault = getVault(route && route.params ? route.params.vaultId : undefined);
  const {wallet, status, address} = useVaultStore();
  const balance = wallet[vault.id] || 0;
  const [amount, setAmount] = useState('');
  const num = parseFloat(amount) || 0;
  const dec = balance < 10 || num < 10 ? 4 : 2;

  let inputError = null;
  if (!address) inputError = 'Stellar wallet required';
  else if (num > balance + 1e-9) inputError = balance > 0 ? 'More than your wallet balance' : `No ${vault.symbol} in your wallet`;

  const valid = num > 0 && !inputError;
  const {quote, error, loading} = useQuote(valid ? `${vault.id}|${address}|${amount}` : null, () =>
    buildDeposit(vault.config, address, parseUnits(amount)),
  );
  const quoteError = error ? humanError(error, 'deposit', vault.symbol) : null;
  const apyKnown = vault.apyLive && vault.apy > 0;

  const onDeposit = () =>
    navigation.push('TransactionStatus', {mode: 'deposit', vaultId: vault.id, amount, prebuilt: quote});

  return (
    <Screen
      keyboard
      header={
        <Header
          title={`Deposit ${vault.symbol}`}
          onBack={() => navigation.goBack()}
          rightIcon="information-circle-outline"
          onRightPress={() => navigation.navigate('EarnDetail', {vaultId: vault.id})}
        />
      }
      footer={
        <>
          <Text style={styles.note}>Rate changes with the market. Withdraw anytime.</Text>
          <Button
            label={valid ? `Deposit ${fmt(num, dec)} ${vault.symbol}` : 'Enter an amount'}
            icon={valid ? 'lock-closed-outline' : undefined}
            disabled={!valid || !!quoteError}
            onPress={onDeposit}
          />
        </>
      }>
      <View style={styles.center}>
        <View style={styles.apyPill}>
          <Ionicons name="trending-up" size={14} color={colors.success} />
          <Text style={styles.apyPillText}>{apyText(vault)} APY · no lock-in</Text>
        </View>
      </View>

      <BigAmount
        label="You deposit"
        value={amount}
        onChange={setAmount}
        symbol={vault.symbol}
        error={inputError && (num > 0 || !address) ? inputError : null}
        sub={vault.price != null ? `≈ ${usd(num * vault.price)}` : null}
      />

      <QuickChips max={balance} value={amount} onChange={setAmount} />

      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>Wallet balance</Text>
        <Text style={styles.balanceValue}>
          {status === 'loading' ? '…' : `${fmt(balance, 4)} ${vault.symbol}`}
        </Text>
      </View>

      <View style={styles.card}>
        <Row
          label="You earn per month"
          strong
          valueStyle={{color: valid && apyKnown ? colors.success : colors.textMuted}}
          value={!apyKnown ? '—' : valid ? earnText((num * vault.apy) / 100 / 12, vault.symbol) : 'Enter an amount'}
        />
        <View style={styles.divider} />
        <Row label="Per year" value={!apyKnown || !valid ? '—' : earnText((num * vault.apy) / 100, vault.symbol)} />
        <Row
          label="Network fee"
          value={quote ? `~${quote.feeXlm.toFixed(5)} XLM` : loading ? 'Checking…' : 'Paid in XLM'}
        />
      </View>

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
  center: {alignItems: 'center', marginTop: spacing.sm},
  apyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.successSoft,
  },
  apyPillText: {color: colors.success, fontSize: 13, fontWeight: '600', marginLeft: 6},
  balance: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 14, paddingHorizontal: 7},
  balanceLabel: {color: colors.textSecondary, fontSize: 13, fontWeight: '500'},
  balanceValue: {color: colors.text, fontSize: 13, fontWeight: '600'},
  // Perps card: 16 radius, 16 padding, cardBg, no border
  card: {marginTop: 14, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 16, backgroundColor: colors.surface},
  divider: {height: 1, backgroundColor: colors.border, marginVertical: 4},
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: 12,
    backgroundColor: colors.dangerSoft,
  },
  errorText: {color: colors.danger, fontSize: 13, marginLeft: 6, flex: 1},
  note: {color: colors.textMuted, fontSize: 12, textAlign: 'center', marginBottom: 10},
}));
