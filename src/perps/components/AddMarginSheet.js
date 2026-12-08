// "Add margin" for one open position.
//   Isolated: POST /fapi/v3/positionMargin (type 1) with the trading key; max = available balance.
//   Cross:    the margin IS the Perps balance, so this hands over to the Deposit sheet with a
//             suggested amount (there is no separate "add margin" call).
// Both show the estimated new liquidation price before confirming (utils/liqMath.js, the alerts
// server's maths) and 2-3 quick amounts (what gets the liquidation price 3% / 10% / 20% away).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Sheet, Row, AmountInput, PrimaryButton, Chip, Label } from "./FundsSheets";
import { modifyPositionMargin, MARGIN_ADD } from "../api/asterTrade";
import { snapshotAccountFrom } from "../alerts/alertsClient";
import { marginModelFor, liqAfterAdding, quickAmounts, liqDistance } from "../utils/liqMath";
import { formatNumber, formatPrice } from "../utils/format";
import { friendlyAsterError } from "../utils/asterErrors";
import { floorToStep, gt, isPositive } from "../utils/decimal";
import { withTimeout } from "../utils/async";
import { logPerpsError } from "../utils/perpsLog";
import { getCachedMarketMeta } from "../api/asterPublic";

const TIMEOUT_MS = 30000;
const usd = (v) => `$${formatNumber(v, 2)}`;
const pctTxt = (x) => `${String(Math.round(x * 1000) / 10)}%`; // 0.03 -> "3%", 0.096 -> "9.6%"

// position: positionRisk row; raw: { account, positionRisk } of the same poll; available: Perps
// available balance (string); onAdded(): isolated margin added; onDeposit(amount): cross -> deposit.
const AddMarginSheet = ({ visible, onClose, theme, position, raw, available, agent, user, onAdded, onDeposit, onResult }) => {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (visible) {
      setAmount("");
      setError(null);
      setBusy(false);
    }
  }, [visible, position && position.symbol]);

  const meta = position ? (getCachedMarketMeta() || {})[position.symbol] || {} : {};
  const model = useMemo(() => (position ? marginModelFor(position, snapshotAccountFrom(raw)) : null), [position, raw]);
  const isolated = model ? model.isolated : position && String(position.marginType || "").toLowerCase().startsWith("iso");
  const max = isolated && isPositive(available) ? Number(available) : null;
  const quick = useMemo(() => (model ? quickAmounts(model, { max: isolated ? max ?? 0 : null }) : []), [model, isolated, max]);
  const preview = model ? liqAfterAdding(model, amount, model.asterLiq) : null;
  const tooMuch = isolated && amount && (max === null || Number(amount) > max);
  const valid = Number(amount) > 0 && !tooMuch;
  const dist = preview ? liqDistance(preview.from, model.mark) : null;

  if (!position) return null;
  const base = meta.baseAsset || position.symbol;
  const isLong = gt(position.positionAmt, "0");
  const price = (v) => (v === null || v === undefined ? "none" : `$${formatPrice(v, meta.tickSize)}`);

  const submit = async () => {
    if (!valid || busy) return;
    if (!isolated) {
      onDeposit(amount);
      return;
    }
    setBusy(true);
    setError(null);
    const amt = floorToStep(amount, "0.01");
    const res = await withTimeout(
      modifyPositionMargin(agent, user, {
        symbol: position.symbol,
        positionSide: position.positionSide,
        amount: amt,
        type: MARGIN_ADD,
      }),
      TIMEOUT_MS
    ).catch(() => ({ error: "timeout", transport: true }));
    if (!mounted.current) return;
    setBusy(false);
    if (res.error) {
      logPerpsError({ step: "margin:add", code: res.code, msg: res.error });
      if (res.transport) {
        onResult({
          type: "info",
          title: "Add margin: status unknown",
          msg: "We didn't get an answer from Aster. Your position is refreshing — check its margin before trying again.",
          refresh: true,
        });
      } else setError(friendlyAsterError(res));
      return;
    }
    onAdded(amt);
  };

  return (
    <Sheet visible={visible} onClose={onClose} busy={busy} theme={theme} title="Add margin">
      <Text style={[styles.sub, { color: theme.inactiveTx }]}>
        {base} {isLong ? "Long" : "Short"} · {isolated ? "Isolated" : "Cross"}
      </Text>
      {preview ? (
        <Row
          theme={theme}
          label="Liquidation now"
          value={`${price(preview.from)}${dist !== null ? ` (${pctTxt(dist)} away)` : ""}`}
        />
      ) : (
        <Text style={[styles.note, { color: theme.inactiveTx }]}>
          Liquidation estimate unavailable right now. You can still add margin.
        </Text>
      )}
      {isolated ? (
        <Row theme={theme} label="Available" value={max !== null ? usd(max) : "—"} />
      ) : (
        <Text style={[styles.note, { color: theme.inactiveTx }]}>
          Cross margin is your Perps balance. Adding margin means depositing more.
        </Text>
      )}
      {quick.length ? (
        <>
          <Label theme={theme}>Quick amounts</Label>
          <View style={styles.chips}>
            {quick.map((q) => (
              <Chip
                key={q.pct}
                theme={theme}
                label={`${usd(q.amount)} · ${pctTxt(q.pct)} away`}
                active={Number(amount) === q.amount}
                onPress={() => setAmount(String(q.amount))}
              />
            ))}
          </View>
        </>
      ) : null}
      <AmountInput
        theme={theme}
        value={amount}
        onChange={(t) => {
          setAmount(t);
          setError(null);
        }}
        suffix="USD"
        onMax={isolated && max !== null ? () => setAmount(floorToStep(String(max), "0.01")) : null}
      />
      {preview && valid ? (
        <View style={[styles.previewBox, { backgroundColor: theme.cardBg }]}>
          <Text style={[styles.previewLabel, { color: theme.inactiveTx }]}>Estimated liquidation</Text>
          <Text style={[styles.previewValue, { color: theme.headingTx }]}>
            {price(preview.from)} → {price(preview.to)}
          </Text>
        </View>
      ) : null}
      {tooMuch ? (
        <Text style={[styles.err, { color: theme.fail }]}>More than your available balance.</Text>
      ) : null}
      {error ? <Text style={[styles.err, { color: theme.fail }]}>{error}</Text> : null}
      <PrimaryButton
        theme={theme}
        label={isolated ? (valid ? `Add ${usd(amount)}` : "Add margin") : valid ? `Deposit ${usd(amount)}` : "Deposit"}
        onPress={submit}
        disabled={!valid}
        busy={busy}
      />
      <Text style={[styles.foot, { color: theme.inactiveTx }]}>
        Estimate only. The final liquidation price is set by Aster and moves with the mark price and funding.
      </Text>
    </Sheet>
  );
};

export default AddMarginSheet;

const styles = StyleSheet.create({
  sub: { fontSize: 14, fontWeight: "600", marginBottom: 6 },
  note: { fontSize: 13, marginVertical: 6, lineHeight: 18 },
  chips: { flexDirection: "row", flexWrap: "wrap" },
  previewBox: { borderRadius: 12, padding: 12, marginTop: 12 },
  previewLabel: { fontSize: 12 },
  previewValue: { fontSize: 17, fontWeight: "700", marginTop: 3 },
  err: { fontSize: 13, marginTop: 8 },
  foot: { fontSize: 11.5, marginTop: 10, lineHeight: 16 },
});
