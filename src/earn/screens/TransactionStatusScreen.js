import React, {useCallback, useEffect, useRef, useState} from 'react';
import {View, Text, TouchableOpacity, BackHandler, Linking} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {Screen, Header, Button, TokenIcon, Spinner} from '../components/ui';
import {Row} from '../components/AmountEntry';
import {getVault, refresh, useVaultStore} from '../store';
import {
  buildDeposit,
  buildWithdraw,
  signXdr,
  submitSigned,
  waitForTx,
  parseUnits,
  toNumber,
  humanError,
} from '../service';
import {getExplorerTxUrl} from '../config';
import {useVaultColors, makeStyles, spacing, radius} from '../theme';
import {fmt, nowTime, apyText} from '../utils';

const PREBUILT_MAX_AGE = 4 * 60 * 1000;

// Phases: 0 preparing, 1 waiting for device approval, 2 sending, 3 confirming, 4 done.
export default function TransactionStatusScreen({navigation, route}) {
  const colors = useVaultColors();
  const styles = useStyles();
  const p = (route && route.params) || {};
  const mode = p.mode === 'withdraw' ? 'withdraw' : 'deposit';
  const {address, positions} = useVaultStore();
  const vault = getVault(p.vaultId);
  const amountStr = String(p.amount || '0');
  const amount = parseFloat(amountStr) || 0;
  const dec = 4;

  const [phase, setPhase] = useState(0);
  const [times, setTimes] = useState({});
  const [error, setError] = useState(null);
  const [hash, setHash] = useState(null);
  const [received, setReceived] = useState(null);
  const running = useRef(false);
  const submitted = useRef(null);

  const finished = phase >= 4;
  const busy = !finished && !error;
  const stamp = k => setTimes(t => ({...t, [k]: nowTime()}));

  const finish = built => {
    setReceived(mode === 'deposit' ? amount : toNumber(built.expectedAssets));
    stamp('done');
    setPhase(4);
    refresh(address);
    setTimeout(() => refresh(address), 6000);
  };

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError(null);
    const cfg = vault.config;
    try {
      if (submitted.current) {
        // Already sent: only re-check confirmation, never sign or submit twice.
        const {txHash, built} = submitted.current;
        setPhase(3);
        await waitForTx(txHash);
        finish(built);
        return;
      }
      setPhase(0);
      setHash(null);

      let built = p.prebuilt && Date.now() - p.prebuilt.builtAt < PREBUILT_MAX_AGE ? p.prebuilt : null;
      if (!built) {
        built =
          mode === 'deposit'
            ? await buildDeposit(cfg, address, parseUnits(amountStr))
            : await buildWithdraw(cfg, address, parseUnits(amountStr), {all: !!p.all});
      }
      setPhase(1);

      const signed = await signXdr(built.xdr);
      stamp('approved');
      setPhase(2);

      const txHash = await submitSigned(signed);
      submitted.current = {txHash, built};
      setHash(txHash);
      stamp('sent');
      setPhase(3);

      await waitForTx(txHash);
      finish(built);
    } catch (e) {
      console.warn('[Earn] tx failed', e && e.message);
      setError(humanError(e, mode, vault.symbol));
    } finally {
      running.current = false;
    }
  }, [address, amountStr, mode, p.all, p.prebuilt, vault.id]);

  useEffect(() => {
    run();
  }, [run]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busy) return true;
      if (finished) {
        navigation.navigate('EarnHome');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [busy, finished, navigation]);

  const done = () => navigation.navigate('EarnHome');
  const openExplorer = () => hash && Linking.openURL(getExplorerTxUrl(hash));
  const sym = vault.symbol;
  const amt = `${fmt(amount, dec)} ${sym}`;
  const pending = !!error && !!hash; // sent, but confirmation timed out
  const failed = !!error && !hash;
  const position = positions.find(x => x.vaultId === vault.id);

  // ---------- Done ----------
  if (finished) {
    return (
      <Screen

        contentStyle={styles.page}
        footer={
          <>
            <Button label="Done" variant="success" onPress={done} />
            <Button
              label="View activity"
              variant="ghost"
              style={styles.mt8}
              onPress={() => {
                navigation.navigate('EarnHome');
                navigation.navigate('TradeHistory');
              }}
            />
          </>
        }>
        <View style={styles.heroTop}>
          <View style={[styles.halo, {backgroundColor: colors.successSoft}]}>
            <View style={[styles.core, {backgroundColor: colors.success}]}>
              <Ionicons name="checkmark" size={38} color={colors.successButtonText} />
            </View>
          </View>
          <Text style={styles.title}>
            {mode === 'deposit' ? `${amt} deposited` : `${fmt(received, dec)} ${sym} withdrawn`}
          </Text>
          <Text style={styles.sub}>
            {mode === 'deposit' ? `It's now earning ${apyText(vault)} a year.` : "It's back in your Stellar wallet."}
          </Text>
        </View>

        <View style={styles.card}>
          <Row label={mode === 'deposit' ? 'You deposited' : 'You received'} value={`${fmt(received, dec)} ${sym}`} strong />
          {position ? (
            <Row label="Now earning" value={`${fmt(position.value, dec)} ${sym} at ${apyText(vault)}`} />
          ) : null}
          <View style={styles.divider} />
          <TouchableOpacity onPress={openExplorer} style={styles.linkRow} accessibilityRole="link">
            <Text style={styles.linkLabel}>Transaction</Text>
            <Text style={styles.linkText}>View on Stellar Expert</Text>
            <Ionicons name="open-outline" size={14} color={colors.accentText} />
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }

  // ---------- Sent but not confirmed yet ----------
  if (pending) {
    return (
      <Screen

        contentStyle={styles.page}
        header={<Header title="" backIcon="close" onBack={done} />}
        footer={
          <>
            <Button label="Check status" icon="refresh" onPress={run} />
            <Button label="View on Stellar Expert" variant="secondary" style={styles.mt8} onPress={openExplorer} />
            <Button label={`Back to Earn`} variant="ghost" style={styles.mt8} onPress={done} />
          </>
        }>
        <View style={[styles.heroTop, styles.heroTight]}>
          <View style={[styles.halo, {backgroundColor: colors.warningSoft}]}>
            <View style={[styles.core, styles.coreRing, {borderColor: colors.warning}]}>
              <Ionicons name="time-outline" size={34} color={colors.warning} />
            </View>
          </View>
          <Text style={styles.title}>Taking longer than usual</Text>
          <Text style={styles.sub}>
            Your {mode === 'deposit' ? 'deposit' : 'withdrawal'} of {amt} was sent to Stellar, but it isn't confirmed yet.
          </Text>
        </View>

        <View style={styles.note}>
          <Ionicons name="shield-checkmark-outline" size={20} color={colors.accentText} />
          <Text style={styles.noteText}>
            <Text style={styles.noteStrong}>Don't {mode === 'deposit' ? 'deposit' : 'withdraw'} again. </Text>
            Check the status in a minute, or open it on Stellar Expert.
          </Text>
        </View>

        <View style={styles.miniSteps}>
          <MiniStep state="done" label="Approved and sent" time={times.sent} />
          <MiniStep state="wait" label="Waiting for confirmation" time="Pending" />
        </View>
      </Screen>
    );
  }

  // ---------- In progress / failed before sending ----------
  const steps = [
    {label: 'Approved on your device', sub: phase <= 1 && !failed ? 'Use your fingerprint, face or passcode' : null, time: times.approved},
    {label: 'Sending to Stellar', sub: phase >= 2 && !failed ? 'In progress…' : null, time: null},
    {label: mode === 'deposit' ? 'Earning' : 'Back in your wallet', sub: null, time: null},
  ];
  const current = phase <= 1 ? 0 : 1;

  return (
    <Screen

      contentStyle={styles.page}
      header={<Header title="" backIcon="close" onBack={busy ? undefined : done} />}
      footer={
        failed ? (
          <>
            <Button label="Try again" icon="refresh" onPress={run} />
            <Button label="Change amount" variant="ghost" style={styles.mt8} onPress={() => navigation.goBack()} />
          </>
        ) : null
      }>
      <View style={[styles.heroTop, styles.heroTight]}>
        <View style={styles.ring}>
          {failed ? (
            <View style={[styles.halo, {backgroundColor: colors.dangerSoft}]}>
              <Ionicons name="close" size={40} color={colors.danger} />
            </View>
          ) : (
            <>
              <View style={styles.spin}>
                <Spinner size={112} thickness={4} color={colors.primary} track={colors.primaryFaint} />
              </View>
              {phase === 1 ? (
                <Ionicons name="finger-print" size={38} color={colors.accentText} />
              ) : (
                <TokenIcon symbol={sym} name={vault.name} size={64} />
              )}
            </>
          )}
        </View>
        <Text style={styles.title}>
          {failed
            ? 'Something went wrong'
            : phase === 1
            ? 'Approve on your device'
            : mode === 'deposit'
            ? `Depositing ${amt}`
            : `Withdrawing ${amt}`}
        </Text>
        <Text style={styles.sub}>{failed ? error : 'Usually a few seconds. Keep the app open.'}</Text>
      </View>

      <View style={styles.card}>
        {steps.map((s, i) => {
          const state = failed ? (i < current ? 'done' : i === current ? 'failed' : 'todo') : i < current ? 'done' : i === current ? 'active' : 'todo';
          return <Step key={s.label} state={state} label={s.label} sub={s.sub} time={s.time} last={i === steps.length - 1} />;
        })}
      </View>

      <View style={[styles.card, styles.mt12]}>
        <Row label="Amount" value={amt} />
        <Row label="From" value={mode === 'deposit' ? 'Your Stellar wallet' : `${sym} pool`} />
        <Row label="To" value={mode === 'deposit' ? `${sym} pool` : 'Your Stellar wallet'} />
      </View>
    </Screen>
  );
}

function Step({state, label, sub, time, last}) {
  const colors = useVaultColors();
  const styles = useStyles();
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        {state === 'done' ? (
          <View style={[styles.dot, {backgroundColor: colors.success}]}>
            <Ionicons name="checkmark" size={14} color={colors.successButtonText} />
          </View>
        ) : state === 'active' ? (
          <View style={[styles.dot, styles.dotRing, {borderColor: colors.primary}]}>
            <View style={[styles.dotInner, {backgroundColor: colors.primary}]} />
          </View>
        ) : state === 'failed' ? (
          <View style={[styles.dot, {backgroundColor: colors.danger}]}>
            <Ionicons name="close" size={14} color={colors.onPrimary} />
          </View>
        ) : (
          <View style={[styles.dot, styles.dotRing, {borderColor: colors.elevated}]} />
        )}
        {!last ? <View style={[styles.railLine, {backgroundColor: state === 'done' ? colors.success : colors.border}]} /> : null}
      </View>
      <View style={[styles.stepBody, last && styles.stepBodyLast]}>
        <View style={styles.stepTop}>
          <Text style={[styles.stepLabel, state === 'todo' && {color: colors.textMuted, fontWeight: '500'}]}>{label}</Text>
          {time ? <Text style={styles.stepTime}>{time}</Text> : null}
        </View>
        {sub ? <Text style={styles.stepSub}>{sub}</Text> : null}
      </View>
    </View>
  );
}

function MiniStep({state, label, time}) {
  const colors = useVaultColors();
  const styles = useStyles();
  return (
    <View style={styles.mini}>
      {state === 'done' ? (
        <View style={[styles.miniDot, {backgroundColor: colors.success}]}>
          <Ionicons name="checkmark" size={12} color={colors.successButtonText} />
        </View>
      ) : (
        <View style={[styles.miniDot, styles.dotRing, {borderColor: colors.warning}]}>
          <View style={[styles.miniInner, {backgroundColor: colors.warning}]} />
        </View>
      )}
      <Text style={styles.miniLabel}>{label}</Text>
      <Text style={[styles.miniTime, state !== 'done' && {color: colors.warning, fontWeight: '600'}]}>{time || ''}</Text>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  page: {paddingHorizontal: 12},
  mt8: {marginTop: spacing.sm},
  mt12: {marginTop: spacing.md},
  heroTop: {alignItems: 'center', paddingTop: 72, paddingBottom: spacing.xxl},
  heroTight: {paddingTop: spacing.xxl},
  ring: {width: 112, height: 112, alignItems: 'center', justifyContent: 'center'},
  spin: {position: 'absolute'},
  halo: {width: 108, height: 108, borderRadius: 54, alignItems: 'center', justifyContent: 'center'},
  core: {width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center'},
  coreRing: {borderWidth: 2, backgroundColor: colors.warningSoft},
  title: {color: colors.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.4, textAlign: 'center', marginTop: spacing.xl},
  sub: {color: colors.textSecondary, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: spacing.sm, maxWidth: 320},

  card: {paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, backgroundColor: colors.surface},
  divider: {height: 1, backgroundColor: colors.border, marginVertical: 6},
  linkRow: {flexDirection: 'row', alignItems: 'center', minHeight: 40},
  linkLabel: {flex: 1, color: colors.textSecondary, fontSize: 14},
  linkText: {color: colors.accentText, fontSize: 14, fontWeight: '600', marginRight: 6},

  step: {flexDirection: 'row'},
  rail: {width: 26, alignItems: 'center'},
  dot: {width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center'},
  dotRing: {borderWidth: 2, backgroundColor: 'transparent'},
  dotInner: {width: 10, height: 10, borderRadius: 5},
  railLine: {width: 2, flex: 1, minHeight: 18, marginVertical: 2},
  stepBody: {flex: 1, marginLeft: 14, paddingTop: 3, paddingBottom: 18},
  stepBodyLast: {paddingBottom: 0},
  stepTop: {flexDirection: 'row', justifyContent: 'space-between'},
  stepLabel: {color: colors.text, fontSize: 15, fontWeight: '600', flex: 1},
  stepTime: {color: colors.textMuted, fontSize: 13},
  stepSub: {color: colors.textSecondary, fontSize: 13, marginTop: 3},

  note: {flexDirection: 'row', alignItems: 'flex-start', padding: 16, borderRadius: 16, backgroundColor: colors.surface},
  noteText: {flex: 1, color: colors.textSecondary, fontSize: 14, lineHeight: 21, marginLeft: spacing.md},
  noteStrong: {color: colors.text, fontWeight: '700'},
  miniSteps: {marginTop: spacing.xxl, paddingHorizontal: 7},
  mini: {flexDirection: 'row', alignItems: 'center', marginBottom: 14},
  miniDot: {width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center'},
  miniInner: {width: 8, height: 8, borderRadius: 4},
  miniLabel: {flex: 1, color: colors.text, fontSize: 14, marginLeft: spacing.md},
  miniTime: {color: colors.textMuted, fontSize: 14},
}));
