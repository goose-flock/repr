// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Label, fontFamily, target, radius, useTheme } from '@/ui';
import { formatDuration, parseDuration, parseNumber } from './logic';

/** Small text button (Up, Down, Remove ...). 44 high. */
export function TextButton({ label, onPress, tone = 'ink2', disabled }: { label: string; onPress: () => void; tone?: 'ink2' | 'warn' | 'ink'; disabled?: boolean }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({ minHeight: target.min, paddingHorizontal: 12, justifyContent: 'center', opacity: disabled ? 0.3 : pressed ? 0.6 : 1 })}
    >
      <Label tone={tone === 'warn' ? 'warn' : tone} color={tone === 'ink' ? palette.ink : undefined}>
        {label}
      </Label>
    </Pressable>
  );
}

/** Filter chip. Selected = inverted ink. */
export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        height: 36,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: radius.half(36),
        borderWidth: 1,
        borderColor: on ? 'transparent' : palette.hair,
        backgroundColor: on ? palette.invBg : 'transparent',
      }}
    >
      <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 15, color: on ? palette.invFg : palette.ink2, includeFontPadding: false }}>
        {label}
      </Text>
    </Pressable>
  );
}

export type NumKind = 'int' | 'decimal' | 'duration';

/** A labelled numeric field. Text is local while typing; `onChange` gets the parsed value or undefined. */
export function NumField({ label, unit, kind, value, onChange, width = 76 }: { label: string; unit?: string; kind: NumKind; value: number | undefined; onChange: (v: number | undefined) => void; width?: number }) {
  const { palette } = useTheme();
  const [text, setText] = useState(() => (value === undefined ? '' : kind === 'duration' ? formatDuration(value) : String(value)));
  return (
    <View style={{ width }}>
      <Label numberOfLines={1}>{unit ? `${label} ${unit}` : label}</Label>
      <TextInput
        accessibilityLabel={unit ? `${label}, ${unit}` : label}
        value={text}
        onChangeText={(t) => {
          setText(t);
          onChange(kind === 'duration' ? parseDuration(t) : kind === 'int' ? int(parseNumber(t)) : parseNumber(t));
        }}
        keyboardType={kind === 'duration' ? 'numbers-and-punctuation' : kind === 'int' ? 'number-pad' : 'decimal-pad'}
        selectTextOnFocus
        placeholder="–"
        placeholderTextColor={palette.ink3}
        style={{
          marginTop: 4,
          height: target.min,
          borderBottomWidth: 1,
          borderBottomColor: palette.hair,
          color: palette.ink,
          fontFamily: fontFamily.numBold,
          fontSize: 28,
          padding: 0,
          fontVariant: ['tabular-nums'],
        }}
      />
    </View>
  );
}

const int = (n: number | undefined) => (n === undefined ? undefined : Math.round(n));
