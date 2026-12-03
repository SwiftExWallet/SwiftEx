import React from 'react';
import {View, Text, TextInput, TouchableOpacity} from 'react-native';
import {useVaultColors, makeStyles, spacing, font, radius} from '../theme';

const trim = n => String(Math.floor(n * 1e4) / 1e4);

export const cleanAmount = t => {
  let c = String(t).replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const parts = c.split('.');
  if (parts.length > 2) c = parts[0] + '.' + parts.slice(1).join('');
  return c;
};

// Big centred amount, like the redesign: label above, number + symbol, optional line below.
export function BigAmount({label, value, onChange, symbol, sub, error}) {
  const colors = useVaultColors();
  const styles = useStyles();
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <TextInput
          value={value}
          onChangeText={t => onChange(cleanAmount(t))}
          placeholder="0.00"
          placeholderTextColor={colors.textMuted}
          keyboardType="decimal-pad"
          accessibilityLabel={`Amount in ${symbol}`}
          style={[styles.input, error && {color: colors.danger}]}
          selectionColor={colors.primary}
        />
        <Text style={styles.symbol}>{symbol}</Text>
      </View>
      {error ? <Text style={[styles.sub, {color: colors.danger}]}>{error}</Text> : sub ? <Text style={styles.sub}>{sub}</Text> : null}
    </View>
  );
}

// 25% / 50% / 75% / Max chips. The chip whose amount equals the typed amount shows as selected.
export function QuickChips({max, value, onChange, lastLabel = 'Max'}) {
  const styles = useStyles();
  const num = parseFloat(value) || 0;
  return (
    <View style={styles.chips} accessibilityRole="radiogroup">
      {[25, 50, 75, 100].map(p => {
        const amt = p === 100 ? trim(max) : trim((max * p) / 100);
        const on = max > 0 && num > 0 && Math.abs(num - parseFloat(amt)) < 1e-9;
        return (
          <TouchableOpacity
            key={p}
            disabled={!(max > 0)}
            accessibilityRole="radio"
            accessibilityState={{selected: on, disabled: !(max > 0)}}
            onPress={() => onChange(amt)}
            activeOpacity={0.8}
            style={[styles.chip, on && styles.chipOn, !(max > 0) && styles.chipOff]}>
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{p === 100 ? lastLabel : `${p}%`}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// A label/value row inside the summary cards.
export function Row({label, value, valueStyle, strong}) {
  const styles = useStyles();
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={[styles.lineValue, strong && styles.lineStrong, valueStyle]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  wrap: {alignItems: 'center', paddingTop: spacing.xxl, paddingBottom: spacing.sm},
  label: {color: colors.textSecondary, fontSize: 14},
  row: {flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', marginTop: 6, maxWidth: '100%'},
  input: {
    color: colors.text,
    fontSize: 52,
    fontWeight: '800',
    letterSpacing: -1.5,
    paddingVertical: 0,
    minWidth: 90,
    maxWidth: 240,
    textAlign: 'right',
  },
  symbol: {color: colors.textMuted, fontSize: 22, fontWeight: '600', marginLeft: spacing.sm},
  sub: {color: colors.textMuted, fontSize: font.md, marginTop: 6},
  chips: {flexDirection: 'row', marginTop: 14, marginHorizontal: -4},
  chip: {
    flex: 1,
    height: 44,
    marginHorizontal: 4,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  chipOn: {backgroundColor: colors.primary},
  chipOff: {opacity: 0.45},
  chipText: {color: colors.textSecondary, fontSize: font.md, fontWeight: '600'},
  chipTextOn: {color: colors.onPrimary},
  line: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 7},
  lineLabel: {color: colors.textSecondary, fontSize: font.md, marginRight: spacing.md},
  lineValue: {color: colors.text, fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right'},
  lineStrong: {fontSize: 17, fontWeight: '700'},
}));
