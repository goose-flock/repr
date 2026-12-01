// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// One activity line of the chat: a done line has a small quiet dot, the line that is
// running has the pulsing orange one. Words in expanded caps, as every label.
import { View } from 'react-native'
import { HonkDot, Label, useTheme } from '@/ui'

export function ActivityRow({ label, live = false }: { label: string; live?: boolean }) {
  const { palette } = useTheme()
  return (
    <View accessible accessibilityLabel={live ? `${label}, working` : label} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 26, paddingTop: 6 }}>
      <View style={{ width: 8, height: 14, alignItems: 'center', justifyContent: 'center' }}>
        {live ? <HonkDot pulse size={8} /> : <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: palette.ink3 }} />}
      </View>
      <Label tone={live ? 'ink' : 'ink2'} style={{ flex: 1, lineHeight: 16 }}>{label}</Label>
    </View>
  )
}
