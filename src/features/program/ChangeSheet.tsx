// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "Change the plan": five rows. Each opens one setup step, prefilled; Start over runs the whole setup.
// No row edits sets, reps or weights.
import { Pressable, View } from 'react-native'
import { Body, Label, useTheme, Sheet } from '@/ui'
import type { SetupDraft } from '../coach-setup/draft'
import { equipmentText, limitsText, timeText } from '../coach-setup/draft'
import { goalTitle } from '../coach-setup/labels'
import type { OnlyStep } from '../coach-setup/change'

export type ChangeChoice = OnlyStep | 'restart'

export function ChangeSheet({
  visible, current, onClose, onChoose,
}: {
  visible: boolean
  current: SetupDraft | null
  onClose: () => void
  onChoose: (c: ChangeChoice) => void
}) {
  const { palette } = useTheme()
  const rows: { choice: ChangeChoice; title: string; sub: string }[] = [
    { choice: 'goal', title: 'Goal', sub: current ? goalTitle(current.archetype) : '' },
    { choice: 'time', title: 'Days and minutes', sub: current ? timeText(current) : '' },
    { choice: 'equipment', title: 'Equipment', sub: current ? equipmentText(current.equipment) : '' },
    { choice: 'limits', title: 'Limits', sub: current ? limitsText(current.limits) : '' },
    { choice: 'restart', title: 'Start over', sub: 'Answer the setup again. Your history stays.' },
  ]
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Label>Change the plan</Label>
      <View style={{ marginTop: 8 }}>
        {rows.map((r) => (
          <Pressable
            key={r.choice}
            accessibilityRole="button"
            accessibilityLabel={r.sub ? `${r.title}. ${r.sub}` : r.title}
            onPress={() => onChoose(r.choice)}
            style={({ pressed }) => ({
              minHeight: 64,
              justifyContent: 'center',
              paddingVertical: 10,
              borderTopWidth: 1,
              borderTopColor: palette.hair2,
              backgroundColor: pressed ? palette.hair2 : 'transparent',
            })}
          >
            <Body>{r.title}</Body>
            {r.sub ? (
              <Body size="secondary" tone="ink3" numberOfLines={1}>
                {r.sub}
              </Body>
            ) : null}
          </Pressable>
        ))}
      </View>
    </Sheet>
  )
}
