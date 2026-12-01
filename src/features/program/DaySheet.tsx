// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// A day of the program, read-only: each exercise with sets, weight, reserve and rest; a row opens the
// exercise detail. There is no editing here, on purpose.
import { Pressable, View } from 'react-native'
import { Body, Label, useTheme, Sheet } from '@/ui'
import type { DayDetail } from './model'

export function DaySheet({
  detail, linkable, onClose, onOpenExercise,
}: {
  detail: DayDetail | null
  /** Exercise ids that exist on this phone, so their rows can open the detail. */
  linkable: ReadonlySet<string>
  onClose: () => void
  onOpenExercise: (exerciseId: string) => void
}) {
  const { palette } = useTheme()
  return (
    <Sheet visible={!!detail} onClose={onClose}>
      {detail ? (
        <View>
          <Label>{detail.weekday}</Label>
          <Body size="title" style={{ marginTop: 6 }}>
            {detail.title}
          </Body>
          {detail.minutes ? (
            <Body size="secondary" tone="ink2" style={{ marginTop: 4 }}>
              About {detail.minutes} min
            </Body>
          ) : null}
          {detail.why ? (
            <Body size="secondary" tone="flock" style={{ marginTop: 10 }}>
              {detail.why}
            </Body>
          ) : null}

          {detail.run ? (
            <View style={{ marginTop: 16 }}>
              {[detail.run.kind, `${detail.run.minutes} min, ${detail.run.zone.toLowerCase()}`, detail.run.pace, detail.run.intervals]
                .filter((x): x is string => !!x)
                .map((line, i) => (
                  <View key={line} style={{ minHeight: 48, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2 }}>
                    <Body tone={i === 0 ? 'ink' : 'ink2'}>{line}</Body>
                  </View>
                ))}
            </View>
          ) : null}

          {detail.items.length ? (
            <View style={{ marginTop: 16 }}>
              {detail.items.map((it, i) => {
                const open = linkable.has(it.exerciseId)
                return (
                  <Pressable
                    key={`${it.moveId}${i}`}
                    accessibilityRole={open ? 'button' : undefined}
                    accessibilityLabel={`${it.name}. ${it.setsLine}. ${it.detailLine}`}
                    disabled={!open}
                    onPress={() => onOpenExercise(it.exerciseId)}
                    style={({ pressed }) => ({
                      minHeight: 64,
                      justifyContent: 'center',
                      paddingVertical: 10,
                      borderTopWidth: 1,
                      borderTopColor: palette.hair2,
                      backgroundColor: pressed ? palette.hair2 : 'transparent',
                    })}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                      <Body strong style={{ flexShrink: 1 }}>
                        {it.name}
                      </Body>
                      <Body tone="ink2">{it.setsLine}</Body>
                    </View>
                    <Body size="secondary" tone="ink3" style={{ marginTop: 2 }}>
                      {it.detailLine}
                    </Body>
                  </Pressable>
                )
              })}
            </View>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  )
}
