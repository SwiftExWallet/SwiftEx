import React, { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, Linking } from "react-native";
import Clipboard from "@react-native-clipboard/clipboard";
import Icon from "../../icon";
import { Step, hhmm, shortHash } from "./WithdrawStatusCard";
import { useAppActive } from "../hooks/useAppActive";
import { stellarStage } from "../stellar/stellarDepositState";
import { stellarTxUrl } from "../stellar/stellarDeposit";
import { PERPS_STELLAR } from "../config";

// Stellar -> Perps progress (same look as the EVM deposit card):
// Submitted on Stellar -> Circle attested -> Waiting for SwiftEx relayer -> Credited in Perps.
// record: see stellar/stellarDepositState.js (newStellarRecord).

const elapsed = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
};

const StellarDepositStatusCard = ({ theme, record }) => {
  const appActive = useAppActive();
  const stage = stellarStage(record);
  const ticking = stage === "submitted" || stage === "attested" || stage === "delayed";
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!ticking || !appActive) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [ticking, appActive]);

  const failed = record.failed;
  const credited = stage === "credited";
  const confirmed = !!record.confirmedAt;
  const attested = !!record.attestedAt;
  const steps = [
    {
      label: "Submitted on Stellar",
      sub: failed && !confirmed
        ? failed.text
        : confirmed
        ? `${record.amount} USDC sent through the SwiftEx router`
        : record.sentAt
        ? "Confirming on Stellar (a few seconds)"
        : "Signing and sending…",
      state: failed && !confirmed ? "failed" : confirmed ? "done" : "active",
      time: hhmm(record.confirmedAt || record.sentAt),
      extra: record.stellarHash ? (
        <View style={styles.txLine}>
          <Text style={[styles.txHash, { color: theme.inactiveTx }]}>{shortHash(record.stellarHash)}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Copy transaction hash"
            onPress={() => Clipboard.setString(record.stellarHash)}
            style={styles.txBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Icon type="ionicon" name="copy-outline" size={14} color={theme.inactiveTx} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="link" onPress={() => Linking.openURL(stellarTxUrl(record.stellarHash))} style={styles.txBtn}>
            <Text style={[styles.link, { color: theme.buttonColor }]}>View on StellarExpert</Text>
          </TouchableOpacity>
        </View>
      ) : null,
    },
  ];
  if (!(failed && !confirmed)) {
    steps.push({
      label: "Circle attested",
      sub: attested
        ? "Circle confirmed the transfer to Arbitrum"
        : confirmed
        ? record.irisSlow
          ? "Taking longer than usual. Your funds are safe; it will continue."
          : `Usually ~40 s · ${elapsed(Date.now() - record.confirmedAt)}`
        : "",
      state: attested ? "done" : confirmed ? "active" : "todo",
      time: hhmm(record.attestedAt),
    });
    steps.push({
      label: "Waiting for SwiftEx relayer",
      sub: credited
        ? "Delivered to your Perps account on Arbitrum"
        : stage === "delayed"
        ? "Delayed — funds are safe, will be credited."
        : attested
        ? `Delivering to Perps · ${elapsed(Date.now() - record.attestedAt)}`
        : "",
      state: credited ? "done" : attested ? "active" : "todo",
      time: "",
    });
    steps.push({
      label: "Credited in Perps",
      sub: credited ? `${record.creditedAmount || record.receiveMax} USDC added` : `About ${record.receiveMin}–${record.receiveMax} USDC`,
      state: credited ? "success" : "todo",
      time: hhmm(record.creditedAt),
    });
  }

  const title = credited ? "Deposit complete" : failed ? "Deposit failed" : stage === "delayed" ? "Deposit delayed" : "Deposit in progress";
  const titleColor = credited ? theme.success : failed ? theme.fail : theme.headingTx;
  return (
    <View style={[styles.card, { backgroundColor: theme.cardBg }]}>
      <View style={styles.header}>
        <Icon
          type="ionicon"
          name={credited ? "checkmark-done-circle" : failed ? "alert-circle" : "arrow-down-circle-outline"}
          size={28}
          color={titleColor}
        />
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: titleColor }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: theme.inactiveTx }]}>
            {record.amount} USDC · Stellar → Perps · {PERPS_STELLAR.etaText}
          </Text>
        </View>
      </View>
      <View style={styles.steps}>
        {steps.map((s, i) => (
          <Step key={s.label} theme={theme} {...s} last={i === steps.length - 1} />
        ))}
      </View>
    </View>
  );
};

export default StellarDepositStatusCard;

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: 16, marginTop: 10 },
  header: { flexDirection: "row", alignItems: "center" },
  headerText: { marginLeft: 10, flex: 1 },
  title: { fontSize: 16, fontWeight: "700" },
  subtitle: { fontSize: 13, marginTop: 2 },
  steps: { marginTop: 14 },
  txLine: { flexDirection: "row", alignItems: "center", marginTop: 4 },
  txHash: { fontSize: 12, fontWeight: "600" },
  txBtn: { paddingHorizontal: 6, paddingVertical: 2 },
  link: { fontSize: 12, fontWeight: "700" },
});
