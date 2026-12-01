// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg';
import { useTheme } from '../../ui';
import { fontFamily } from '@goose/tokens';
import type { ChartData } from './exerciseStats';
import { fmt } from './logic';

/** One series, no fills, drawn to scale on a labelled axis. Real values on the axis. */
export function TrendChart({ chart, label }: { chart: ChartData; label: string }) {
  const { palette } = useTheme();
  const { box, width, height, slots } = chart;
  const pts = slots.flatMap((s) => (s.y === null ? [] : [s]));
  const text = { fontFamily: fontFamily.numMedium, fontSize: 11, fill: palette.ink3 } as const;
  const peak = chart.peak >= 0 ? slots[chart.peak] : null;
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} accessibilityLabel={label}>
      {chart.yTicks.map((t, i) => (
        <Line
          key={`g${i}`}
          x1={box.left}
          x2={width}
          y1={t.y}
          y2={t.y}
          stroke={i === 0 ? palette.hair : palette.hair2}
          strokeWidth={1}
        />
      ))}
      {chart.yTicks.map((t, i) => (
        <SvgText key={`t${i}`} x={0} y={t.y + 4} {...text}>
          {t.text}
        </SvgText>
      ))}
      {pts.length > 1 && (
        <Polyline points={pts.map((s) => `${s.x},${s.y}`).join(' ')} fill="none" stroke={palette.ink} strokeWidth={1.6} />
      )}
      {pts.map((s) => {
        const i = slots.indexOf(s);
        if (i === chart.peak) return null;
        return s.lighter ? (
          <Circle key={`p${i}`} cx={s.x} cy={s.y!} r={3.5} fill={palette.ground} stroke={palette.ink} strokeWidth={1.4} />
        ) : (
          <Circle key={`p${i}`} cx={s.x} cy={s.y!} r={3.5} fill={palette.ink} />
        );
      })}
      {peak && peak.y !== null && (
        <>
          <Circle cx={peak.x} cy={peak.y} r={5} fill={palette.invBg} stroke={palette.ink} strokeWidth={1.4} />
          <SvgText x={Math.min(peak.x, width)} y={Math.max(peak.y - 11, 10)} textAnchor="end" {...text} fill={palette.ink}>
            {fmt(peak.value ?? 0)}
          </SvgText>
        </>
      )}
      {slots.map((s, i) => (
        <SvgText key={`x${i}`} x={s.x} y={height - 12} textAnchor={i === 0 ? 'start' : i === slots.length - 1 ? 'end' : 'middle'} {...text}>
          {s.label}
        </SvgText>
      ))}
    </Svg>
  );
}
