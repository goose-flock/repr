// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, Text } from 'react-native';
import { Body, Label, fontFamily, useTheme, Sheet } from '@/ui';

export interface ConfirmSpec {
  title: string;
  body: string;
  /** The one primary action, an inverted-ink slab. */
  confirm: string;
  /** The quiet way back. */
  cancel: string;
  onConfirm: () => void;
}

/** What "Finish workout?" asks, from how much is logged. */
export function finishConfirm(logged: number, onConfirm: () => void): ConfirmSpec {
  return logged
    ? {
        title: 'Finish workout?',
        body: `${logged} ${logged === 1 ? 'set' : 'sets'} logged. Sets you did not log are dropped.`,
        confirm: 'Finish',
        cancel: 'Keep going',
        onConfirm,
      }
    : { title: 'Nothing logged yet', body: 'Finishing now discards this session.', confirm: 'Discard', cancel: 'Keep going', onConfirm };
}

export const discardConfirm = (onConfirm: () => void): ConfirmSpec => ({
  title: 'Discard this session?',
  body: 'Nothing from it is kept.',
  confirm: 'Discard',
  cancel: 'Keep it',
  onConfirm,
});

/** The in-app replacement for a stock Alert: the same sheet as the rest of the session, one inverted-ink slab, one quiet way back. */
export function ConfirmSheet({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const { palette } = useTheme();
  return (
    <Sheet scroll={false} visible={spec !== null} onClose={onClose}>
      <Label>{spec?.title ?? ''}</Label>
      <Body tone="ink2" style={{ marginTop: 10 }}>{spec?.body ?? ''}</Body>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          const go = spec?.onConfirm;
          onClose();
          go?.();
        }}
        style={({ pressed }) => ({ marginTop: 20, minHeight: 64, justifyContent: 'center', paddingHorizontal: 20, backgroundColor: palette.invBg, opacity: pressed ? 0.88 : 1 })}
      >
        <Text style={{ fontFamily: fontFamily.numBold, fontSize: 28, color: palette.invFg }}>{spec?.confirm ?? ''}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onClose} style={{ minHeight: 56, justifyContent: 'center', alignItems: 'center', marginTop: 4 }}>
        <Label tone="ink2">{spec?.cancel ?? ''}</Label>
      </Pressable>
    </Sheet>
  );
}
