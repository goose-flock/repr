// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Figure, Label, Pill, fontFamily, useTheme, Sheet } from '@/ui';
import { entryDisplay, entryValue, openEntry, pressKey, type Entry, type Key } from './keypad';
import type { SetValuesRow } from '@/data/repo/session';
import { editPatch, fieldsOf, type DisplayUnits, type FieldKey, type SetView } from './values';

export interface EditTarget {
  /** "Barbell back squat · set 3". */
  title: string;
  view: SetView;
  focus: FieldKey;
  /** The set is already logged: the change corrects this one only. */
  logged: boolean;
}

const KEYS: (Key | null)[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

/**
 * The numeric keypad sheet: weight / reps / time / distance with the unit from the exercise. Both
 * numbers of the set are one tap apart; "Set" writes them in one go and the sets below follow.
 */
export function EditSheet(p: {
  target: EditTarget | null;
  units: DisplayUnits;
  onApply: (patch: SetValuesRow) => void;
  onClose: () => void;
}) {
  // Mounted only while open, so every opening starts from the set's current numbers.
  return p.target ? <EditBody {...p} target={p.target} /> : null;
}

function EditBody({
  target,
  units,
  onApply,
  onClose,
}: {
  target: EditTarget;
  units: DisplayUnits;
  onApply: (patch: SetValuesRow) => void;
  onClose: () => void;
}) {
  const { palette } = useTheme();
  const [entries, setEntries] = useState<Partial<Record<FieldKey, Entry>>>(() => {
    const e: Partial<Record<FieldKey, Entry>> = {};
    for (const f of fieldsOf(target.view)) if (f.editable) e[f.key] = openEntry(f.entry, f.raw);
    return e;
  });
  const [focus, setFocus] = useState<FieldKey>(target.focus);
  const fields = fieldsOf(target.view).filter((f) => f.editable);
  const cur = entries[focus];

  const apply = () => {
    let patch: SetValuesRow = {};
    for (const f of fields) {
      const e = entries[f.key];
      const v = e ? entryValue(e) : null;
      if (v == null || v === f.raw) continue;
      patch = { ...patch, ...editPatch(f.key, v, units) };
    }
    if (Object.keys(patch).length) onApply(patch);
    onClose();
  };

  return (
    <Sheet scroll={false} visible onClose={onClose}>
      <Label tone="ink2">{target.title}</Label>
      <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3, marginTop: 4 }}>
        {target.logged ? 'Corrects this set only.' : 'The sets below follow.'}
      </Text>

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
        {fields.map((f) => {
          const on = f.key === focus;
          const e = entries[f.key];
          return (
            <Pressable
              key={f.key}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${f.label}${f.unit ? ` in ${f.unit}` : ''}`}
              onPress={() => setFocus(f.key)}
              style={{
                flex: 1,
                minHeight: 88,
                padding: 12,
                borderWidth: on ? 2 : 1,
                borderColor: on ? palette.ink : palette.hair,
                justifyContent: 'space-between',
              }}
            >
              <Label tone={on ? 'ink' : 'ink3'}>
                {f.label}
                {f.unit ? ` · ${f.unit}` : ''}
              </Label>
              <Figure value={e ? entryDisplay(e) : f.text} size="row" color={on ? palette.ink : palette.ink2} />
            </Pressable>
          );
        })}
      </View>

      <View style={{ marginTop: 16, flexDirection: 'row', flexWrap: 'wrap' }}>
        {KEYS.map((k, i) => {
          const hidden = k === '.' && (cur?.kind !== 'decimal');
          return (
            <Pressable
              key={i}
              disabled={hidden}
              accessibilityRole="button"
              accessibilityLabel={k === 'back' ? 'Delete' : k === '.' ? 'Decimal point' : String(k)}
              onPress={() => k && cur && setEntries((s) => ({ ...s, [focus]: pressKey(cur, k) }))}
              style={({ pressed }) => ({
                width: '33.333%',
                height: 64,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? palette.hair2 : 'transparent',
              })}
            >
              {hidden ? null : (
                k === 'back' ? (
                  <Svg width={32} height={24} viewBox="0 0 32 24">
                    <Path d="M11 2h19v20H11L2 12z" fill="none" stroke={palette.ink} strokeWidth={1.6} />
                    <Path d="M16 8l8 8M24 8l-8 8" stroke={palette.ink} strokeWidth={1.6} />
                  </Svg>
                ) : (
                  <Text style={{ fontFamily: fontFamily.numMedium, fontSize: 32, color: palette.ink, includeFontPadding: false }}>{k}</Text>
                )
              )}
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
        <Pill label="Cancel" onPress={onClose} style={{ flex: 1 }} />
        <Pill label="Set" inverted onPress={apply} style={{ flex: 2 }} />
      </View>
    </Sheet>
  );
}
