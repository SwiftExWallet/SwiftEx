// Perps funds <-> the wallet's Stellar USDC. Shown only when PERPS_STELLAR_FUNDS_ENABLED (dev builds).
//  - StellarDepositPanel: Stellar USDC -> Perps (router bridge_to_aster, Circle CCTP, SwiftEx relayer).
//  - StellarWithdrawPanel: Perps -> Stellar wallet (Arbitrum USDC under the hood). "Coming soon"
//    while the withdraw contract is not deployed (nothing is signed).
// The basic UI pieces (Row, AmountInput, PrimaryButton, Label) come from FundsSheets via `ui`.
import React, { useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from "react-native";
import { useSelector } from "react-redux";
import { PERPS_STELLAR, PERPS_STELLAR_WITHDRAW, PERPS_STELLAR_DEPOSIT_SIMULATE_ONLY } from "../config";
import {
  loadStellarFunds,
  readRouterState,
  quoteStellarDeposit,
  precheckStellarDeposit,
  prepareStellarDeposit,
  signStellarDeposit,
  simulateSignedDeposit,
  fromStroops,
  friendlyStellarError,
  buildUsdcTrustlineTx,
  toStroops,
} from "../stellar/stellarDeposit";
import { startStellarDeposit } from "../storage/depositTracker";
import { stellarWithdrawUnavailable } from "../stellar/stellarWithdraw";
import { gt, isPositive, sub } from "../utils/decimal";
import DepositStatusCard from "./DepositStatusCard";
import WithdrawStatusCard from "./WithdrawStatusCard";
import { logPerpsError } from "../utils/perpsLog";

const S = PERPS_STELLAR;
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-6)}` : "");
const pctBps = (bps) => `${bps / 100}%`;

const useMounted = () => {
  const m = useRef(true);
  useEffect(() => {
    m.current = true;
    return () => {
      m.current = false;
    };
  }, []);
  return m;
};

// ------------------------------------------------------------------ dev preview of the status card
// Dev builds only: shows the status card in each state with a made-up record (the tracker is not
// touched; nothing is sent).
const PREVIEW_STAGES = ["submitted", "attested", "delayed", "credited", "failed"];
const previewDepositRecord = (stage, base) => {
  const t = Date.now();
  const r = {
    source: "stellar",
    user: base.user,
    stellarUser: base.stellarUser,
    asset: "USDC",
    amount: base.amount,
    receiveMin: base.receiveMin,
    receiveMax: base.receiveMax,
    startedAt: t - 200000,
    stellarHash: "1a90289e00000000000000000000000000000000000000000000000000000258",
    sentAt: t - 190000,
    confirmedAt: stage === "failed" ? null : t - 185000,
    attestedAt: ["attested", "delayed", "credited"].includes(stage) ? t - 140000 : null,
    relayDelayed: stage === "delayed",
    creditedAt: stage === "credited" ? t - 20000 : null,
    creditedAmount: stage === "credited" ? base.receiveMin : null,
    failed: stage === "failed" ? { step: "deposit", text: "The Stellar transaction failed. Your USDC stayed in your wallet (only the network fee was spent)." } : null,
  };
  return r;
};

const DevPreview = ({ theme, render }) => {
  const [i, setI] = useState(-1);
  if (!__DEV__) return null;
  return (
    <View style={styles.devBox}>
      <TouchableOpacity accessibilityRole="button" onPress={() => setI((n) => (n + 1) % PREVIEW_STAGES.length)}>
        <Text style={[styles.link, { color: theme.buttonColor }]}>
          {i < 0 ? "Preview status card (dev, mocked)" : `Preview: ${PREVIEW_STAGES[i]} — tap for next`}
        </Text>
      </TouchableOpacity>
      {i >= 0 ? render(PREVIEW_STAGES[i]) : null}
    </View>
  );
};

// ------------------------------------------------------------------ Deposit
export const StellarDepositPanel = ({ theme, user, ui, onClose }) => {
  const { Row, AmountInput, PrimaryButton, Label } = ui;
  const stellarUser = useSelector((s) => (s && s.STELLAR_PUBLICK_KEY) || null);
  const mounted = useMounted();
  const [funds, setFunds] = useState(null);
  const [router, setRouter] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [amount, setAmount] = useState("");
  const [prep, setPrep] = useState(null); // prepareStellarDeposit result
  const [phase, setPhase] = useState("form"); // form | preparing | review | signing | simulated | sending
  const [err, setErr] = useState(null);
  const [simResult, setSimResult] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!stellarUser) return;
    setLoadErr(null);
    setFunds(null);
    loadStellarFunds(stellarUser)
      .then((f) => mounted.current && setFunds(f))
      .catch(() => mounted.current && setLoadErr("Couldn't load your Stellar balance. Check your connection."));
    readRouterState(stellarUser)
      .then((r) => mounted.current && setRouter(r))
      .catch(() => mounted.current && setRouter(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stellarUser, tick]);

  const feeBps = router ? router.feeBps : S.feeBps;
  const quote = amount ? quoteStellarDeposit({ amount, feeBps }) : null; // live router fee (<= 0.5%)
  // Account / trustline problems show before any amount is typed.
  const accountErr = funds && (!funds.exists || !funds.hasTrustline) ? precheckStellarDeposit({ funds, router, quote: null }) : null;
  const inline = accountErr || (amount && funds ? (isPositive(amount) ? precheckStellarDeposit({ funds, router, quote }) : "Enter an amount") : null);

  const onMax = () => {
    if (funds && funds.usdcStroops > 0n) setAmount(fromStroops(funds.usdcStroops));
  };

  const doReview = async () => {
    setErr(null);
    setPhase("preparing");
    const p = await prepareStellarDeposit({ stellarUser, evmUser: user, quote });
    if (!mounted.current) return;
    if (!p.ok) {
      setPhase("form");
      setErr(p.error);
      return;
    }
    const again = precheckStellarDeposit({ funds, router, quote, feeXlmStroops: p.feeXlmStroops });
    if (again) {
      setPhase("form");
      setErr(again);
      return;
    }
    setPrep(p);
    setPhase("review");
  };

  const doConfirm = async () => {
    if (!prep || phase !== "review") return; // double-tap guard
    setErr(null);
    setPhase("signing");
    let signed = null;
    try {
      signed = await signStellarDeposit(prep.xdr);
    } catch (e) {
      if (!mounted.current) return;
      setPhase("review");
      setErr(friendlyStellarError(e));
      return;
    }
    if (!mounted.current) return;
    if (PERPS_STELLAR_DEPOSIT_SIMULATE_ONLY) {
      // Test build: prove the signed tx is valid without sending it.
      const sim = await simulateSignedDeposit(signed);
      signed = null;
      if (!mounted.current) return;
      if (!sim.ok) {
        setPhase("review");
        setErr(sim.error);
        return;
      }
      setSimResult(sim);
      setPhase("simulated");
      return;
    }
    setPhase("sending");
    const res = await startStellarDeposit({ user, stellarUser, quote: prep.quote, signedXdr: signed, validUntil: prep.validUntil }).catch((e) => {
      logPerpsError({ step: "stellar-deposit:exception", msg: e && e.message });
      return { ok: false, error: "Something went wrong. Check the deposit status before trying again." };
    });
    signed = null;
    if (!mounted.current) return;
    if (!res.ok) {
      setPhase("review");
      setErr(res.error);
    }
    // ok: the sheet switches to the status card (tracker record).
  };

  if (!stellarUser) {
    return <Text style={[styles.err, { color: theme.fail }]}>This wallet has no Stellar account.</Text>;
  }

  const q = phase === "review" || phase === "signing" || phase === "simulated" ? prep.quote : quote;
  const busy = phase === "preparing" || phase === "signing" || phase === "sending";
  return (
    <View>
      <Text style={[styles.note, { color: theme.inactiveTx }]}>
        From your Stellar wallet {short(stellarUser)} to your Perps balance (USDC via Circle).
      </Text>
      {loadErr ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => setTick((n) => n + 1)}>
          <Text style={[styles.err, { color: theme.fail }]}>{loadErr} Tap to retry.</Text>
        </TouchableOpacity>
      ) : null}
      <Row theme={theme} label="Stellar USDC" value={funds ? `${funds.usdc} USDC` : loadErr ? "—" : "…"} />
      <Row theme={theme} label="Stellar XLM (free)" value={funds ? `${funds.xlmFree} XLM` : loadErr ? "—" : "…"} />

      {phase === "form" || phase === "preparing" ? (
        <>
          <Label theme={theme}>Amount</Label>
          <AmountInput theme={theme} value={amount} onChange={(t) => { setAmount(t); setErr(null); }} onMax={funds && funds.usdcStroops > 0n ? onMax : null} suffix="USDC" />
          {inline ? <Text style={[styles.err, { color: theme.fail }]}>{inline}</Text> : null}
        </>
      ) : (
        <Row theme={theme} label="Amount" value={`${q.amount} USDC`} />
      )}

      <Row theme={theme} label={`SwiftEx fee (${pctBps(feeBps)})`} value={q ? `${q.fee} USDC` : "—"} />
      <Row theme={theme} label="Circle fee" value={`${S.circleMaxFee} USDC`} />
      <Row theme={theme} label="Relay fee (max)" value={`${S.maxRelayFee} USDC`} />
      <Row
        theme={theme}
        label="You'll receive in Perps"
        value={q && !inline ? `~${q.receiveMin} USDC` : "—"}
      />
      {q && !inline ? (
        <Text style={[styles.small, { color: theme.inactiveTx }]}>
          At least {q.receiveMin}, up to {q.receiveMax} USDC (the relayer keeps only what its gas costs, at most {S.maxRelayFee}).
        </Text>
      ) : null}
      <Row theme={theme} label="Arrives in" value={S.etaText} />
      <Row theme={theme} label="Minimum" value={`${router ? fromStroops(router.minStroops) : S.minAmount} USDC`} />
      {prep && phase !== "form" ? <Row theme={theme} label="Network fee (XLM)" value={`~${fromStroops(prep.feeXlmStroops)} XLM`} /> : null}

      {err ? <Text style={[styles.err, { color: theme.fail }]}>{err}</Text> : null}

      {phase === "simulated" ? (
        <>
          <Text style={[styles.okTxt, { color: theme.success }]}>
            Simulated OK — signed transaction is valid (burns {simResult && simResult.burnStroops !== null ? fromStroops(simResult.burnStroops) : "?"} USDC). Not sent: this test build only simulates.
          </Text>
          <DevPreview
            theme={theme}
            render={(stage) => (
              <DepositStatusCard theme={theme} record={previewDepositRecord(stage, { user, stellarUser, amount: q.amount, receiveMin: q.receiveMin, receiveMax: q.receiveMax })} />
            )}
          />
          <PrimaryButton theme={theme} label="Done" onPress={onClose} />
        </>
      ) : phase === "review" || phase === "signing" || phase === "sending" ? (
        <>
          <Text style={[styles.note, { color: theme.inactiveTx }]}>
            Simulation OK. You'll sign one Stellar transaction. The SwiftEx relayer completes the deposit on Arbitrum.
          </Text>
          <PrimaryButton
            theme={theme}
            label={PERPS_STELLAR_DEPOSIT_SIMULATE_ONLY ? `Sign & simulate ${q.amount} USDC (not sent)` : `Confirm deposit of ${q.amount} USDC`}
            onPress={doConfirm}
            busy={busy}
          />
          <TouchableOpacity disabled={busy} onPress={() => { setPhase("form"); setErr(null); }} style={styles.secondary}>
            <Text style={[styles.secondaryTxt, { color: theme.inactiveTx }]}>Back</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <PrimaryButton theme={theme} label="Review" onPress={doReview} busy={phase === "preparing"} disabled={!funds || !amount || !!inline || !quote || !user} />
          <DevPreview
            theme={theme}
            render={(stage) => {
              const pq = quote && !inline ? quote : quoteStellarDeposit({ amount: "2", feeBps });
              return <DepositStatusCard theme={theme} record={previewDepositRecord(stage, { user, stellarUser, amount: pq.amount, receiveMin: pq.receiveMin, receiveMax: pq.receiveMax })} />;
            }}
          />
        </>
      )}
    </View>
  );
};

// ------------------------------------------------------------------ Withdraw
// usdcOpt: the Perps USDC withdraw option on Arbitrum ({ max, fee }) or null.
export const StellarWithdrawPanel = ({ theme, ui, usdcOpt }) => {
  const { Row, AmountInput, PrimaryButton } = ui;
  const stellarUser = useSelector((s) => (s && s.STELLAR_PUBLICK_KEY) || null);
  const mounted = useMounted();
  const [funds, setFunds] = useState(null);
  const [amount, setAmount] = useState("");
  const [trust, setTrust] = useState(null); // null | 'checking' | { ok, text }
  const unavailable = stellarWithdrawUnavailable();

  useEffect(() => {
    if (!stellarUser) return;
    loadStellarFunds(stellarUser)
      .then((f) => mounted.current && setFunds(f))
      .catch(() => mounted.current && setFunds(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stellarUser]);

  const asterFee = usdcOpt ? usdcOpt.fee : null;
  const max = usdcOpt ? usdcOpt.max : null;
  const totalFee = asterFee !== null ? String(Number(asterFee) + Number(PERPS_STELLAR_WITHDRAW.maxRelayFee)) : null;
  const receive = totalFee !== null && isPositive(amount) && gt(amount, totalFee) ? sub(amount, totalFee) : null;
  let inline = null;
  if (amount && !isPositive(amount)) inline = "Enter an amount";
  else if (amount && max !== null && gt(amount, max)) inline = "More than you can withdraw right now";
  else if (amount && totalFee !== null && !gt(amount, totalFee)) inline = "Amount must be more than the fees";

  // "Add USDC" (trustline) — this build only builds + checks it (never signed or sent).
  const checkTrustline = async () => {
    setTrust("checking");
    try {
      const tx = await buildUsdcTrustlineTx(stellarUser);
      const need = toStroops("0.5") + tx.feeXlmStroops; // new trustline reserve + fee
      const ok = funds && funds.xlmFreeStroops >= need;
      if (mounted.current)
        setTrust({
          ok,
          text: ok
            ? "Trustline transaction built and checked (not sent in this test build). Add USDC from your Stellar assets screen for now."
            : `Adding USDC needs ~${fromStroops(need)} XLM free; you have ${funds ? funds.xlmFree : "0"}.`,
        });
    } catch (e) {
      if (mounted.current) setTrust({ ok: false, text: friendlyStellarError(e) });
    }
  };

  if (!stellarUser) return <Text style={[styles.err, { color: theme.fail }]}>This wallet has no Stellar account.</Text>;
  const noTrust = funds && funds.exists && !funds.hasTrustline;
  return (
    <View>
      <Row theme={theme} label="Withdrawable (USDC)" value={max !== null ? `${max} USDC` : "—"} />
      <AmountInput theme={theme} value={amount} onChange={setAmount} suffix="USDC" onMax={max !== null ? () => setAmount(String(max)) : null} />
      {inline ? <Text style={[styles.err, { color: theme.fail }]}>{inline}</Text> : null}
      <Row theme={theme} label="Aster fee (Arbitrum)" value={asterFee !== null ? `${asterFee} USDC` : "…"} />
      <Row theme={theme} label="SwiftEx relay fee (max)" value={`${PERPS_STELLAR_WITHDRAW.maxRelayFee} USDC`} />
      <Row theme={theme} label="Circle fee" value="0 USDC" />
      <Row theme={theme} label="You'll receive" value={receive !== null ? `~${receive} USDC` : "—"} />
      <Row theme={theme} label="Arrives in" value={PERPS_STELLAR_WITHDRAW.etaText} />
      <View style={styles.rowTop}>
        <Text style={[styles.rowLabel, { color: theme.inactiveTx }]}>To (your Stellar wallet)</Text>
      </View>
      <Text selectable style={[styles.address, { color: theme.headingTx }]}>{stellarUser}</Text>
      {funds && !funds.exists ? (
        <Text style={[styles.err, { color: theme.fail }]}>Your Stellar wallet isn't activated yet. Add some XLM to it first.</Text>
      ) : null}
      {noTrust ? (
        <>
          <Text style={[styles.err, { color: theme.warn }]}>Your Stellar wallet needs USDC added (trustline) to receive it.</Text>
          <TouchableOpacity accessibilityRole="button" onPress={checkTrustline} disabled={trust === "checking"}>
            {trust === "checking" ? <ActivityIndicator color={theme.buttonColor} /> : <Text style={[styles.link, { color: theme.buttonColor }]}>Add USDC to my Stellar wallet</Text>}
          </TouchableOpacity>
          {trust && trust !== "checking" ? <Text style={[styles.small, { color: trust.ok ? theme.success : theme.fail }]}>{trust.text}</Text> : null}
        </>
      ) : null}
      {unavailable ? (
        <Text style={[styles.note, { color: theme.warn }]}>Withdraw to Stellar is coming soon. Nothing is signed yet.</Text>
      ) : null}
      <DevPreview
        theme={theme}
        render={(stage) => (
          <WithdrawStatusCard
            theme={theme}
            tracking={{
              destination: "stellar",
              amount: amount || "10",
              fee: totalFee || "0.1",
              receive: receive || "9.8",
              requestedAt: Date.now() - 300000,
              sentAt: stage !== "submitted" ? Date.now() - 200000 : null,
              stellarSentAt: ["delayed", "credited"].includes(stage) ? Date.now() - 100000 : null,
              receivedAt: stage === "credited" ? Date.now() - 10000 : null,
              failed: stage === "failed" ? { text: "It didn't complete. Your USDC stays in Perps." } : null,
            }}
          />
        )}
      />
      <PrimaryButton theme={theme} label={unavailable || "Review"} disabled={!!unavailable || !amount || !!inline || noTrust} onPress={() => {}} />
    </View>
  );
};

const styles = StyleSheet.create({
  note: { fontSize: 13, marginVertical: 6, lineHeight: 18 },
  small: { fontSize: 12, marginBottom: 4, lineHeight: 16 },
  err: { fontSize: 13, marginTop: 6 },
  okTxt: { fontSize: 13, marginTop: 10, fontWeight: "600", lineHeight: 18 },
  link: { fontSize: 13, fontWeight: "700", marginVertical: 6 },
  secondary: { alignItems: "center", paddingVertical: 12 },
  secondaryTxt: { fontSize: 15, fontWeight: "600" },
  rowTop: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 },
  rowLabel: { fontSize: 14 },
  address: { fontSize: 13, fontWeight: "600", marginBottom: 4 },
  devBox: { marginTop: 8 },
});
