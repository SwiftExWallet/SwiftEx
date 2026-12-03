// Sections of the PnL screen built from buildPnlModel() (see pnlModel.js).
// Each section renders nothing when its data is missing, so older engine
// responses simply show fewer sections.
import React, { useState } from "react";
import { View, Text, TouchableOpacity, Image, ScrollView } from "react-native";
import Icon from "../../icon";
import StellarTokenList from "../exchange/crypto-exchange-front-end-main/src/pages/stellar/Tokens.json";
import { fmtMoney, fmtPct, fmtAmount, assetKey } from "./pnlModel";

const ICONS = new Map(
    (StellarTokenList?.assets || [])
        .filter((a) => a?.icon && a?.code)
        .map((a) => [assetKey(a.code, a.issuer), a.icon]),
);

const signColor = (v, theme) =>
    v === null || v === undefined || Number(v) === 0
        ? theme.dim
        : Number(v) > 0 ? theme.mint : theme.rose;

const TokenAvatar = ({ row, theme, styles }) => {
    const [failed, setFailed] = useState(false);
    const uri = row.isDefi ? null : ICONS.get(assetKey(row.asset, row.issuer));
    if (uri && !failed) {
        return (
            <Image
                source={{ uri }}
                style={styles.tokenIcon}
                onError={() => setFailed(true)}
            />
        );
    }
    return (
        <View style={[styles.tokenIcon, styles.tokenIconFallback]}>
            {row.isDefi ? (
                <Icon name="layers-outline" size={17} color={theme.purple} type="ionicon" />
            ) : (
                <Text style={styles.tokenIconLetter}>
                    {String(row.label || "?").charAt(0).toUpperCase()}
                </Text>
            )}
        </View>
    );
};

// Earn rows: net deposited (deposited − withdrawn in the period) sits next to
// the value, so the difference reads as the gain. Gross deposits alone looked
// like a loss after a partial withdrawal.
const earnSubline = (row) => {
    const yieldText = `Yield ${fmtMoney(row.pnl, { sign: true })}`;
    if (row.netDeposited !== null && row.netDeposited !== undefined) {
        const flow = row.netDeposited >= 0
            ? `Net deposited ${fmtMoney(row.netDeposited)}`
            : `Net withdrawn ${fmtMoney(-row.netDeposited)}`;
        return `${flow}\n${yieldText}`; // yield on its own line: never split mid-amount
    }
    if (row.deposited !== null && row.deposited !== undefined) {
        return `Deposited ${fmtMoney(row.deposited)}\n${yieldText}`;
    }
    return yieldText;
};

const PnlText = ({ pnl, pct, styles, theme, align = "right" }) => {
    if (pnl === null || pnl === undefined) return null;
    return (
        <Text
            style={[styles.holdingPnl, { color: signColor(pnl, theme), textAlign: align }]}
            numberOfLines={1}
        >
            {fmtMoney(pnl, { sign: true })}
            {pct !== null && pct !== undefined ? ` (${fmtPct(pct)})` : ""}
        </Text>
    );
};

// Share price: vault shares trade near $1, so keep 6 decimals (as in d671ff8).
const fmtSharePrice = (v) =>
    v === null || v === undefined ? "—" : `$${Number(v).toFixed(6)}`;

// Vault details for an open Earn row (fields from the engine's defiPositions).
const VaultDetails = ({ row, styles, theme }) => {
    const v = row.vault;
    if (!v) return null;
    const lines = [
        ["Shares", v.shares !== null ? fmtAmount(v.shares) : null],
        ["Share price", v.sharePrice !== null ? fmtSharePrice(v.sharePrice) : null],
        ["Cost basis", v.costBasis !== null ? fmtMoney(v.costBasis) : null],
        ["Deposited", row.deposited !== null ? fmtMoney(row.deposited) : null],
        ["Withdrawn", row.withdrawn !== null ? fmtMoney(row.withdrawn) : null],
        ["Realized", v.realized !== null ? fmtMoney(v.realized, { sign: true }) : null, v.realized],
        ["Unrealized", v.unrealized !== null ? fmtMoney(v.unrealized, { sign: true }) : null, v.unrealized],
    ].filter(([, text]) => text !== null);
    if (!lines.length) return null;
    return (
        <View style={styles.vaultDetails}>
            {lines.map(([label, text, signed]) => (
                <View key={label} style={styles.detailLine}>
                    <Text style={styles.detailLineLabel}>{label}</Text>
                    <Text
                        style={[
                            styles.detailLineValue,
                            signed !== undefined && { color: signColor(signed, theme) },
                        ]}
                    >
                        {text}
                    </Text>
                </View>
            ))}
        </View>
    );
};

const HoldingRow = ({ row, styles, theme, last }) => {
    const [open, setOpen] = useState(false);
    const canOpen = row.isDefi && !!row.vault;
    const body = (
    <View style={[styles.holdingRow, last && !open && styles.holdingRowLast]}>
        <TokenAvatar row={row} theme={theme} styles={styles} />
        <View style={styles.holdingMain}>
            <View style={styles.holdingTitleRow}>
                <Text style={styles.holdingLabel} numberOfLines={1}>
                    {row.label}
                </Text>
                {row.isDefi && (
                    <View style={styles.earnTag}>
                        <Text style={styles.earnTagText}>Earn</Text>
                    </View>
                )}
            </View>
            <Text style={styles.holdingSub} numberOfLines={row.isDefi ? 2 : 1}>
                {row.isDefi ? earnSubline(row) : `${fmtAmount(row.amount)} ${row.asset}`}
            </Text>
        </View>
        <View style={styles.holdingRight}>
            <Text style={styles.holdingValue} numberOfLines={1}>
                {row.notValued ? "Not valued" : fmtMoney(row.value)}
            </Text>
            {!row.isDefi && <PnlText pnl={row.pnl} pct={row.pnlPct} styles={styles} theme={theme} />}
            {row.isDefi && row.pnlPct !== null && (
                <Text style={[styles.holdingPnl, { color: signColor(row.pnl, theme) }]}>
                    {fmtPct(row.pnlPct)}
                </Text>
            )}
            {canOpen && (
                <Icon
                    name={open ? "chevron-up" : "chevron-down"}
                    size={13}
                    color={theme.dim}
                    type="ionicon"
                />
            )}
        </View>
    </View>
    );
    if (!canOpen) return body;
    return (
        <TouchableOpacity activeOpacity={0.8} onPress={() => setOpen((v) => !v)}>
            {body}
            {open && <VaultDetails row={row} styles={styles} theme={theme} />}
        </TouchableOpacity>
    );
};

export const HoldingsSection = ({ holdings, styles, theme }) => {
    const [showClosed, setShowClosed] = useState(false);
    const { open, closedDefi, hiddenDust, largest } = holdings;
    if (!open.length && !closedDefi.length) return null;
    return (
        <View style={styles.sectionCard}>
            <View style={styles.sectionCardHeader}>
                <Text style={styles.sectionCardTitle}>Holdings</Text>
                {largest?.label && open.length > 1 && (
                    <Text style={styles.sectionCardMeta} numberOfLines={1}>
                        Largest: {largest.label}
                    </Text>
                )}
            </View>
            {open.map((row, i) => (
                <HoldingRow
                    key={row.key}
                    row={row}
                    styles={styles}
                    theme={theme}
                    last={i === open.length - 1 && !closedDefi.length}
                />
            ))}
            {hiddenDust > 0 && (
                <Text style={styles.sectionFootnote}>
                    {hiddenDust} small {hiddenDust === 1 ? "balance" : "balances"} under $0.01 hidden
                </Text>
            )}
            {closedDefi.length > 0 && (
                <>
                    <TouchableOpacity
                        activeOpacity={0.8}
                        style={styles.closedToggle}
                        onPress={() => setShowClosed((v) => !v)}
                    >
                        <Text style={styles.closedToggleText}>Closed ({closedDefi.length})</Text>
                        <Icon
                            name={showClosed ? "chevron-up" : "chevron-down"}
                            size={16}
                            color={theme.dim}
                            type="ionicon"
                        />
                    </TouchableOpacity>
                    {showClosed &&
                        closedDefi.map((row) => (
                            <View key={row.key} style={styles.closedRow}>
                                <View style={styles.holdingMain}>
                                    <View style={styles.holdingTitleRow}>
                                        <Text style={styles.closedLabel} numberOfLines={1}>
                                            {row.label}
                                        </Text>
                                        <View style={styles.earnTag}>
                                            <Text style={styles.earnTagText}>Earn</Text>
                                        </View>
                                    </View>
                                    <Text style={styles.holdingSub} numberOfLines={1}>
                                        {row.deposited !== null ? `In ${fmtMoney(row.deposited)} · ` : ""}
                                        Out {fmtMoney(row.withdrawn)}
                                    </Text>
                                </View>
                                <PnlText pnl={row.pnl} styles={styles} theme={theme} />
                            </View>
                        ))}
                </>
            )}
        </View>
    );
};

export const DebtSection = ({ debt, styles, theme }) => {
    if (!debt) return null;
    return (
        <View style={styles.sectionCard}>
            <View style={styles.sectionCardHeader}>
                <Text style={styles.sectionCardTitle}>Debt</Text>
                {debt.estimated && <Text style={styles.sectionCardMeta}>Estimated</Text>}
            </View>
            <View style={styles.debtRow}>
                <Text style={styles.debtLabel}>Owed</Text>
                <Text style={[styles.debtValue, { color: theme.rose }]}>
                    {fmtMoney(debt.totalDebt)}
                </Text>
            </View>
            {debt.rows.length > 1 &&
                debt.rows.map((r) => (
                    <View key={r.key} style={styles.debtSubRow}>
                        <Text style={styles.debtSubLabel} numberOfLines={1}>{r.label}</Text>
                        <Text style={styles.debtSubLabel}>{fmtMoney(r.owed)}</Text>
                    </View>
                ))}
            {debt.rows.length === 1 && (
                <Text style={styles.debtSubLabel}>{debt.rows[0].label}</Text>
            )}
            {debt.debtPnL !== null && (
                <View style={styles.debtRow}>
                    <Text style={styles.debtLabel}>Debt P&L</Text>
                    <Text style={[styles.debtValue, { color: signColor(debt.debtPnL, theme) }]}>
                        {fmtMoney(debt.debtPnL, { sign: true })}
                    </Text>
                </View>
            )}
            {debt.netPnL !== null && (
                <View style={[styles.debtRow, styles.debtNetRow]}>
                    <Text style={styles.debtNetLabel}>Net P&L</Text>
                    <Text style={[styles.debtNetValue, { color: signColor(debt.netPnL, theme) }]}>
                        {fmtMoney(debt.netPnL, { sign: true })}
                    </Text>
                </View>
            )}
        </View>
    );
};

export const WarningsLine = ({ warnings, onPress, styles, theme }) => {
    if (!warnings) return null;
    return (
        <TouchableOpacity activeOpacity={0.8} style={styles.warnLine} onPress={onPress}>
            <Icon name="alert-circle-outline" size={16} color={theme.warn} type="ionicon" />
            <Text style={styles.warnLineText} numberOfLines={2}>
                {warnings.line}
            </Text>
            <Icon name="chevron-forward" size={15} color={theme.warn} type="ionicon" />
        </TouchableOpacity>
    );
};

export const WarningsDetailView = ({ warnings, data, onCostBasis, styles, theme }) => (
    <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.detailScroll}
        showsVerticalScrollIndicator={false}
    >
        {(warnings?.items || []).map((item) => (
            <View key={item.key} style={styles.detailListCard}>
                <Text style={[styles.warnTitle, { color: theme.warn }]}>
                    {item.short.charAt(0).toUpperCase() + item.short.slice(1)}
                </Text>
                <Text style={styles.infoExplain}>{item.detail}</Text>
                {item.assets.length > 0 && (
                    <Text style={[styles.infoExplain, { color: theme.text, marginTop: 6 }]}>
                        {item.assets.join(", ")}
                    </Text>
                )}
                {item.key === "costBasis" && (
                    <TouchableOpacity activeOpacity={0.8} onPress={onCostBasis}>
                        <Text style={styles.linkText}>How is it estimated?</Text>
                    </TouchableOpacity>
                )}
            </View>
        ))}
        <View style={[styles.detailListCard, { marginBottom: 24 }]}>
            <Text style={styles.detailSectionLabel}>DATA</Text>
            {[
                ["Ledger rows", data.rawCount],
                ["Trades after merging", data.collapsedCount],
                ["Skipped rows", data.skippedCount],
                ["Rows without a price", data.noPriceCount],
            ]
                .filter(([, v]) => v !== undefined && v !== null)
                .map(([label, v]) => (
                    <View key={label} style={styles.detailLine}>
                        <Text style={styles.detailLineLabel}>{label}</Text>
                        <Text style={styles.detailLineValue}>{String(v)}</Text>
                    </View>
                ))}
        </View>
    </ScrollView>
);
