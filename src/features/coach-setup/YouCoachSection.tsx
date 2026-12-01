// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * You screen, coach section: goal, schedule, equipment, limits, program, re-run setup.
 * Each row shows what is true now and opens the one setup step that changes it (the change goes
 * through the proposal card), or the setup itself when there is no program yet.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Body, Label, space, useTheme } from '@/ui'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import { useCoach } from '@/features/coach/useCoach'
import { deviceUtcOffset } from '../../coach'
import type { Program } from '../../coach/types'
import { programHeadline } from '../program/model'
import { draftFromProgram, equipmentText, limitsText, timeText } from './draft'
import { goalTitle } from './labels'

function Row({ title, sub, onPress }: { title: string; sub?: string; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${title}. ${sub}` : title}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <Body>{title}</Body>
      <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {sub ? (
          <Body size="secondary" tone="ink2" numberOfLines={1} style={{ flexShrink: 1 }}>
            {sub}
          </Body>
        ) : null}
        <Body size="secondary" tone="ink3">
          ›
        </Body>
      </View>
    </Pressable>
  )
}

function Section({ children }: { children: ReactNode }) {
  const { palette } = useTheme()
  return (
    <View style={{ marginTop: space[32], borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[16] }}>
      <Label>Coach</Label>
      <View style={{ marginTop: space[16] }}>{children}</View>
    </View>
  )
}

export function YouCoachSection() {
  const router = useRouter()
  const coach = useCoach()
  const [state, setState] = useState<{ program: Program; headline: string } | null | undefined>(undefined)

  useFocusEffect(
    useCallback(() => {
      let live = true
      coach
        .program()
        .then((p) => live && setState(p ? { program: p, headline: programHeadline(p, Date.now(), deviceUtcOffset) } : null))
        .catch(() => live && setState(null))
      return () => {
        live = false
      }
    }, [coach]),
  )

  if (state === undefined) return null
  const program = state?.program ?? null
  const go = (href: string) => () => router.push(href as never)
  const d = program ? draftFromProgram(program) : null

  return (
    <Section>
      {d && program ? (
        <>
          <Row title="Goal" sub={goalTitle(d.archetype)} onPress={go('/coach/setup?only=goal')} />
          <Row title="Days and minutes" sub={timeText(d)} onPress={go('/coach/setup?only=time')} />
          <Row title="Equipment" sub={equipmentText(d.equipment)} onPress={go('/coach/setup?only=equipment')} />
          <Row title="Limits" sub={limitsText(d.limits)} onPress={go('/coach/setup?only=limits')} />
          <Row title="Program" sub={state!.headline} onPress={go('/coach/program')} />
          <Row title="Run setup again" onPress={go('/coach/setup')} />
        </>
      ) : (
        ASK_COACH_ENABLED ? (
          <>
            <Row title="Set up by talking" sub="Goosie asks, you answer" onPress={() => router.push({ pathname: '/coach/ask', params: { from: 'setup', focus: '1' } })} />
            <Row title="Set up with taps" sub="A few taps" onPress={go('/coach/setup')} />
          </>
        ) : (
          <Row title="Set up your coach" sub="A few taps" onPress={go('/coach/setup')} />
        )
      )}
      <Body size="secondary" tone="ink3" style={{ marginTop: 12 }}>
        The coach runs on this phone. It is free and works offline.
      </Body>
    </Section>
  )
}
