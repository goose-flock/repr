// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Figure, useReducedMotion, useTheme } from '@goose/ui-native';
import { drainFraction, formatClock } from '@goose/ui-native/logic';

export interface RestClockProps {
  /** Seconds left. */
  seconds: number;
  /** Seconds the rest started at, for the drain line. */
  total: number;
}

/** The 168 clock in the live accent with a 3 px drain line under it. Digits swap, never roll. */
export function RestClock({ seconds, total }: RestClockProps) {
  const { palette, accent, accentText } = useTheme();
  const reduced = useReducedMotion();
  const f = useSharedValue(drainFraction(seconds, total));
  useEffect(() => {
    f.value = withTiming(drainFraction(seconds, total), { duration: reduced ? 0 : 1000, easing: Easing.linear });
  }, [seconds, total, reduced, f]);
  const fill = useAnimatedStyle(() => ({ width: `${f.value * 100}%` }));
  return (
    <View accessible accessibilityRole="timer" accessibilityLabel={`Rest, ${formatClock(seconds)} left`}>
      <Figure value={formatClock(seconds)} size="clock" color={accentText} />
      <View style={{ height: 3, backgroundColor: palette.hair, marginTop: 24 }}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: accent }, fill]} />
      </View>
    </View>
  );
}
