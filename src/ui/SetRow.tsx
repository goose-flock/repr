// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, Text, View } from 'react-native';
import { fontFamily, target } from '@goose/tokens';
import { CheckIcon, Egg, Figure, useTheme, type EggState } from '@goose/ui-native';

export interface SetRowProps {
  /** "1", "4", "1A". */
  index: string;
  state: EggState;
  value: string;
  unit?: string;
  times?: string;
  timesUnit?: string;
  /** The numbers are not known yet. */
  empty?: boolean;
  timesEmpty?: boolean;
  /** A planned set with nothing of its own says whom it follows: "Follows set 1" replaces the figure. */
  follows?: string;
  /** Superset rows name the movement: "Ring dips". */
  name?: string;
  /** Right-hand note: "just now". */
  note?: string;
  /** The row just logged: a 2 px ink bar on its left edge. */
  just?: boolean;
  onPress?: () => void;
}

/** egg · figures · unit · state. 44 high, hairline above. Done rows go quiet; planned rows quieter. */
export function SetRow({ index, state, value, unit, times, timesUnit, empty, timesEmpty, follows, name, note, just, onPress }: SetRowProps) {
  const { palette } = useTheme();
  const color = state === 'planned' ? palette.ink3 : just ? palette.ink : palette.ink2;
  const body = (
    <View
      style={{
        minHeight: target.min,
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
        borderLeftWidth: just ? 2 : 0,
        borderLeftColor: palette.ink,
      }}
    >
      <View style={{ width: 28, paddingLeft: just ? 8 : 0 }}>
        <Egg state={state} size={16} />
      </View>
      <Text
        style={{
          width: 30,
          fontFamily: fontFamily.numMedium,
          fontSize: 15,
          color: palette.ink3,
          fontVariant: ['tabular-nums'],
          includeFontPadding: false,
        }}
      >
        {index}
      </Text>
      {name ? (
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink2, marginRight: 8 }}
        >
          {name}
        </Text>
      ) : null}
      {follows ? (
        <Text style={{ flexShrink: 1, fontFamily: fontFamily.wordRegular, fontSize: 15, lineHeight: 20, color: palette.ink3 }}>{follows}</Text>
      ) : (
        <Figure value={value} unit={unit} times={times} timesUnit={timesUnit} empty={empty} timesEmpty={timesEmpty} size="list" color={color} />
      )}
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        {note ? (
          <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 12, color: palette.ink3 }}>{note}</Text>
        ) : null}
        {state === 'done' ? <CheckIcon color={color} /> : null}
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {body}
    </Pressable>
  );
}
