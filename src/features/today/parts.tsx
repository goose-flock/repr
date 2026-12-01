// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Pressable, View } from 'react-native'
import { Body, Figure, Label, useTheme } from '@/ui'
import { ChevronRight } from '@goose/ui-native'

export function Hairline() {
  const { palette } = useTheme()
  return <View style={{ height: 1, backgroundColor: palette.hair2 }} />
}

export function Stats({ stats }: { stats: { value: string; label: string }[] }) {
  const { palette } = useTheme()
  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: palette.hair }}>
      {stats.map((s, i) => (
        <View
          key={s.label}
          style={{ flex: 1, paddingVertical: 14, paddingLeft: i ? 14 : 0, gap: 8, borderLeftWidth: i ? 1 : 0, borderLeftColor: palette.hair2 }}
        >
          <Figure value={s.value} size="list" weight="bold" />
          {/* one line: "EXERCISES" broke as "EXERCISE / S" in a third of a 360 dp screen */}
          <Label numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{s.label}</Label>
        </View>
      ))}
    </View>
  )
}

/** A 64 dp hairline row in the style of the plan lines: the ways in that the slab does not cover. */
export function WayIn({ title, detail, onPress }: { title: string; detail: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      onPress={onPress}
      style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: palette.hair2 }}
    >
      <View style={{ flex: 1 }}>
        <Body tone="ink">{title}</Body>
        <Body size="secondary" tone="ink3">{detail}</Body>
      </View>
      <ChevronRight size={18} color={palette.ink3} />
    </Pressable>
  )
}
