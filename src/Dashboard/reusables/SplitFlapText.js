import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from "react-native";

// Split-flap ("departure board") text. Each character sits in its own cell;
// when the value changes the cell flips: the top half of the old character
// folds down, then the bottom half of the new one lands. Digits roll through
// the characters between old and new (3 -> 4 -> 5), anything else flips once.

const DIGITS = "0123456789";
const FLIP_MS = 70; // one flip
const STAGGER_MS = 35; // delay between neighbouring cells

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { reduceMotion = !!v; }).catch(() => {});

function nextStep(from, to) {
  const a = DIGITS.indexOf(from);
  const b = DIGITS.indexOf(to);
  if (a >= 0 && b >= 0) return DIGITS[(a + 1) % 10];
  return to;
}

function cellWidth(ch, fontSize) {
  if (ch === "." || ch === "," || ch === ":") return fontSize * 0.34;
  if (ch === " ") return fontSize * 0.3;
  return fontSize * 0.66;
}

function Half({ ch, half, h, w, textStyle }) {
  return (
    <View style={{ height: h / 2, width: w, overflow: "hidden" }}>
      {/* full-height box, glyph centred without lineHeight (iOS pushes text
          down when lineHeight is set, which clipped the bottom) */}
      <View style={{ height: h, width: w, marginTop: half === "bottom" ? -h / 2 : 0, justifyContent: "center", alignItems: "center" }}>
        <Text allowFontScaling={false} numberOfLines={1} style={[textStyle, styles.char]}>
          {ch}
        </Text>
      </View>
    </View>
  );
}

const FlapCell = React.memo(function FlapCell({ char, index, h, fontSize, textStyle, tileColor }) {
  const [pair, setPair] = useState({ from: char, to: char });
  const progress = useRef(new Animated.Value(1)).current;
  const shownRef = useRef(char);
  const targetRef = useRef(char);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; progress.stopAnimation(); }, [progress]);

  useEffect(() => {
    targetRef.current = char;
    if (runningRef.current) return; // the loop below picks the new target up
    if (reduceMotion) {
      shownRef.current = char;
      setPair({ from: char, to: char });
      return;
    }
    const step = (delay) => {
      if (!mountedRef.current) return;
      const from = shownRef.current;
      const target = targetRef.current;
      if (from === target) {
        runningRef.current = false;
        setPair((p) => (p.from === target && p.to === target ? p : { from: target, to: target }));
        return;
      }
      runningRef.current = true;
      const to = nextStep(from, target);
      setPair({ from, to });
      progress.setValue(0);
      Animated.timing(progress, {
        toValue: 1,
        duration: FLIP_MS,
        delay,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(() => {
        shownRef.current = to;
        step(0);
      });
    };
    step(index * STAGGER_MS);
  }, [char, index, progress]);

  const w = cellWidth(pair.to, fontSize);
  const topRotate = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: ["0deg", "-90deg", "-90deg"] });
  const topOpacity = progress.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [1, 1, 0, 0] });
  const botRotate = progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: ["90deg", "90deg", "0deg"] });
  const botOpacity = progress.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [0, 0, 1, 1] });
  const tile = tileColor ? { backgroundColor: tileColor } : null;

  return (
    <View style={[styles.cell, { width: w, height: h }, tileColor && styles.tileCell]}>
      {/* static: top of the new char, bottom of the old char */}
      <View style={[styles.topHalf, tile]}>
        <Half ch={pair.to} half="top" h={h} w={w} textStyle={textStyle} />
      </View>
      <View style={[styles.bottomHalf, tile]}>
        <Half ch={pair.from} half="bottom" h={h} w={w} textStyle={textStyle} />
      </View>
      {/* moving flaps */}
      <Animated.View
        style={[styles.flap, styles.topHalf, tile, { top: 0, transformOrigin: "bottom", opacity: topOpacity, transform: [{ perspective: 400 }, { rotateX: topRotate }] }]}
      >
        <Half ch={pair.from} half="top" h={h} w={w} textStyle={textStyle} />
      </Animated.View>
      <Animated.View
        style={[styles.flap, styles.bottomHalf, tile, { top: h / 2, transformOrigin: "top", opacity: botOpacity, transform: [{ perspective: 400 }, { rotateX: botRotate }] }]}
      >
        <Half ch={pair.to} half="bottom" h={h} w={w} textStyle={textStyle} />
      </Animated.View>
      {tileColor ? <View style={[styles.divider, { top: h / 2 - 0.5 }]} /> : null}
    </View>
  );
});

/**
 * <SplitFlapText text="$1,234.56" style={{ fontSize: 44, color: "#fff" }} tileColor="#1c1c1e" />
 * - style: text style; fontSize is required for sizing (defaults to 16).
 * - tileColor: optional; draws a board tile behind each character.
 * - Cells are keyed from the right, so when the number grows a digit the
 *   existing digits stay put and the new one appears on the left.
 */
function SplitFlapText({ text, style, tileColor, containerStyle }) {
  const str = String(text ?? "");
  const flat = StyleSheet.flatten(style) || {};
  const { marginTop, marginBottom, marginLeft, marginRight, margin, marginVertical, marginHorizontal, ...textStyle } = flat;
  const fontSize = textStyle.fontSize || 16;
  // Even height so the two halves split on a whole pixel.
  const h = Math.ceil((fontSize * 1.4) / 2) * 2;
  const chars = str.split("");

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={str}
      style={[styles.row, { marginTop, marginBottom, marginLeft, marginRight, margin, marginVertical, marginHorizontal }, containerStyle]}
    >
      {chars.map((ch, i) => (
        <FlapCell
          key={chars.length - i}
          char={ch}
          index={i}
          h={h}
          fontSize={fontSize}
          textStyle={textStyle}
          tileColor={tileColor}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  cell: { overflow: "visible" },
  tileCell: { marginHorizontal: 1.5, borderRadius: 6, overflow: "hidden" },
  topHalf: { overflow: "hidden" },
  bottomHalf: { overflow: "hidden" },
  flap: { position: "absolute", left: 0, right: 0, backfaceVisibility: "hidden" },
  char: { textAlign: "center", includeFontPadding: false, textAlignVertical: "center", fontVariant: ["tabular-nums"] },
  divider: { position: "absolute", left: 0, right: 0, height: 1, backgroundColor: "rgba(0,0,0,0.35)" },
});

export default React.memo(SplitFlapText);
