import React, {useRef, useState} from 'react';
import {View, Text, PanResponder, StyleSheet} from 'react-native';
import Svg, {Defs, LinearGradient, Stop, Line, Path, Circle, Rect, Text as SvgText} from 'react-native-svg';

// Same look and touch behaviour as the P&L chart (Dashboard/reusables/PnlOverView.js Sparkline):
// smooth line, fading fill, 3 grid lines, labels on the right, dots at start/end/peak/trough,
// drag to see a dated tooltip. Kept separate so the P&L screen is untouched.
const TOP = 14;
const BOTTOM = 22;
const LEFT = 4;
const RIGHT = 54;

const scale = arr => {
  const max = Math.max(...arr);
  const min = Math.min(...arr);
  const pad = (max - min || Math.abs(max) * 1e-6 || 1) * 0.12;
  return {sMax: max + pad, sMin: min - pad};
};

const smoothPath = pts => {
  let p = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    p += ` C ${(p1.x + (p2.x - p0.x) / 6).toFixed(1)} ${(p1.y + (p2.y - p0.y) / 6).toFixed(1)} ${(
      p2.x -
      (p3.x - p1.x) / 6
    ).toFixed(1)} ${(p2.y - (p3.y - p1.y) / 6).toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return p;
};

export default function Sparkline({
  data,
  dates = [],
  width = 320,
  height = 120,
  color = '#34D399',
  formatValue = v => String(v),
  formatDate = d => String(d),
  formatAxis,
  labelColor = '#8D8E99',
  tooltipBg = '#14151F',
  gridColor = '#FFFFFF',
  dotStroke = '#101116',
}) {
  const [activeIdx, setActiveIdx] = useState(null);
  const layoutRef = useRef({x: 0, width});
  const lenRef = useRef(0);
  const timerRef = useRef(null);
  lenRef.current = data ? data.length : 0;

  const getIdx = pageX => {
    const cw = layoutRef.current.width - LEFT - RIGHT;
    const ratio = Math.min(1, Math.max(0, (pageX - layoutRef.current.x - LEFT) / cw));
    return Math.round(ratio * (lenRef.current - 1));
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        if (timerRef.current) clearTimeout(timerRef.current);
        setActiveIdx(getIdx(e.nativeEvent.pageX));
      },
      onPanResponderMove: e => setActiveIdx(getIdx(e.nativeEvent.pageX)),
      onPanResponderRelease: () => {
        timerRef.current = setTimeout(() => setActiveIdx(null), 2000);
      },
      onPanResponderTerminate: () => setActiveIdx(null),
    }),
  ).current;

  if (!data || data.length < 2) return null;

  const chartH = height - TOP - BOTTOM;
  const chartW = width - LEFT - RIGHT;
  const {sMax, sMin} = scale(data);
  const toX = i => LEFT + (i / (data.length - 1)) * chartW;
  const toY = v => TOP + (1 - (v - sMin) / (sMax - sMin)) * chartH;

  const pts = data.map((v, i) => ({x: toX(i), y: toY(v)}));
  const line = smoothPath(pts);
  const area = `${line} L ${toX(data.length - 1)} ${TOP + chartH} L ${LEFT} ${TOP + chartH} Z`;

  const last = data.length - 1;
  const peak = data.indexOf(Math.max(...data));
  const trough = data.indexOf(Math.min(...data));
  const dotIdx = data.length > 12 ? [...new Set([0, last, peak, trough])] : data.map((_, i) => i);

  const axis = formatAxis || formatValue;
  const yLabels = [sMax, (sMax + sMin) / 2, sMin].map(v => ({y: toY(v), label: axis(v)}));
  const ticks = dates.length >= 3 ? [0, Math.floor((dates.length - 1) / 2), dates.length - 1] : dates.length === 2 ? [0, 1] : [];

  const active = activeIdx !== null && activeIdx < pts.length ? pts[activeIdx] : null;
  const tipW = 124;
  const tipH = 36;
  const tipX = active ? Math.min(Math.max(active.x - tipW / 2, LEFT), LEFT + chartW - tipW) : 0;
  const tipY = active ? Math.max(active.y - tipH - 8, TOP) : 0;

  return (
    <View
      style={{width, height: height + 5}}
      onLayout={e => {
        e.target.measure((_x, _y, w, _h, pageX) => {
          layoutRef.current = {x: pageX, width: w};
        });
      }}
      {...pan.panHandlers}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id="earnSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <Stop offset="65%" stopColor={color} stopOpacity="0.06" />
            <Stop offset="100%" stopColor={color} stopOpacity="0" />
          </LinearGradient>
        </Defs>

        {[0, 0.5, 1].map(v => (
          <Line
            key={v}
            x1={LEFT}
            y1={TOP + v * chartH}
            x2={LEFT + chartW}
            y2={TOP + v * chartH}
            stroke={gridColor}
            strokeWidth={0.4}
            opacity={0.08}
          />
        ))}

        <Path d={area} fill="url(#earnSparkGrad)" />
        <Path d={line} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />

        {dotIdx.map(i => (
          <Circle key={i} cx={pts[i].x} cy={pts[i].y} r={i === last ? 3.5 : 2.5} fill={color} stroke={dotStroke} strokeWidth={1.2} />
        ))}

        {yLabels.map((yl, i) => (
          <SvgText key={i} x={LEFT + chartW + 5} y={yl.y + 3.5} fill={labelColor} fontSize="7.5" fontWeight="600">
            {yl.label}
          </SvgText>
        ))}

        {active ? (
          <>
            <Line
              x1={active.x}
              y1={TOP}
              x2={active.x}
              y2={TOP + chartH}
              stroke={color}
              strokeWidth={1}
              strokeDasharray="3 4"
              opacity={0.55}
            />
            <Circle cx={active.x} cy={active.y} r={5.5} fill={color} stroke={dotStroke} strokeWidth={2} />
            <Rect x={tipX} y={tipY} width={tipW} height={tipH} rx={7} fill={tooltipBg} opacity={0.93} />
            <SvgText x={tipX + 9} y={tipY + 13} fill={labelColor} fontSize="8" fontWeight="700">
              {formatDate(dates[activeIdx])}
            </SvgText>
            <SvgText x={tipX + 9} y={tipY + 27} fill={color} fontSize="10" fontWeight="900">
              {formatValue(data[activeIdx])}
            </SvgText>
          </>
        ) : null}
      </Svg>

      <View style={[styles.xLabels, {paddingLeft: LEFT, paddingRight: RIGHT}]}>
        {ticks.map(i => (
          <Text key={i} style={[styles.xLabel, {color: labelColor}]}>
            {formatDate(dates[i], true)}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  xLabels: {flexDirection: 'row', justifyContent: 'space-between', marginTop: -3},
  xLabel: {fontSize: 9},
});
