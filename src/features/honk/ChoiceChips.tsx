// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Reply chips under the newest reply: a tap sends the chip as the person's message.
import { View } from 'react-native'
import { Pill } from '@/ui'

export function ChoiceChips({ choices, onPick }: { choices: string[]; onPick: (c: string) => void }) {
  if (!choices.length) return null
  return (
    <View accessibilityRole="menu" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {choices.map((c) => <Pill key={c} label={c} height={44} onPress={() => onPick(c)} />)}
    </View>
  )
}
