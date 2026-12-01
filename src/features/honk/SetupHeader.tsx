// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The header of the setup-by-talking chat: the mark, "SET UP · n OF 5", five segments of
// progress. The small link under the composer is its own piece (SetupTapsLink) so the screen places it.
import { Pressable, View } from 'react-native'
import { Label, Mark, space, useTheme } from '@/ui'
import { SETUP_STEPS, setupLabel } from './setupProgress'

export function SetupHeader({ step }: { step: number }) {
  const { palette } = useTheme()
  return (
    <View accessible accessibilityLabel={`Set up, step ${step} of ${SETUP_STEPS}`} style={{ paddingTop: space[16], paddingBottom: space[12], gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 }}>
        <Mark size={20} />
        <Label tone="ink">{setupLabel(step)}</Label>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {Array.from({ length: SETUP_STEPS }, (_, i) => (
          <View key={i} style={{ flex: 1, height: 2, backgroundColor: i < step ? palette.ink : palette.hair }} />
        ))}
      </View>
    </View>
  )
}

export function SetupTapsLink({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" accessibilityLabel="Set up with taps instead" onPress={onPress} hitSlop={8} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Label tone="ink2">Set up with taps instead</Label>
    </Pressable>
  )
}
