// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  Body,
  Cells,
  Figure,
  Label,
  Screen,
  Segmented,
  Slab,
  checkInOptions,
  slabLabel,
  useTheme,
  type FeelValue,
} from '@/ui'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import { AskCoachEntry } from '@/features/honk/AskCoachEntry'
import { CheckinLine } from './CheckinLine'
import { checkinKey, checkinTarget } from './checkinLine'
import { dayText, feelNote, feelShort, finishedAtText, prViews, recapStats, type PrView } from './recap'
import { useFinish } from './useFinish'

const feelOptions = (['too_easy', 'right', 'too_hard', 'pain'] as const).map((value) => ({ value, label: feelShort[value] }))

function Stat({ value, label, first }: { value: string; label: string; first?: boolean }) {
  const { palette } = useTheme()
  return (
    <View
      style={{
        flex: 1,
        paddingTop: 14,
        paddingBottom: 12,
        paddingLeft: first ? 0 : 14,
        borderLeftWidth: first ? 0 : 1,
        borderLeftColor: palette.hair2,
        gap: 8,
      }}
    >
      <Figure value={value} size="list" weight="bold" />
      <Label>{label}</Label>
    </View>
  )
}

/** The PR is inverted ink, not accent: it is yours, not an instruction. */
function PrTag() {
  const { palette } = useTheme()
  return (
    <View style={{ height: 20, paddingHorizontal: 7, justifyContent: 'center', backgroundColor: palette.invBg }}>
      <Label color={palette.invFg} style={{ fontSize: 11, lineHeight: 14 }}>
        PR
      </Label>
    </View>
  )
}

function PrHero({ pr }: { pr: PrView }) {
  return (
    <View style={{ paddingTop: 18, paddingBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <PrTag />
        <Body size="secondary" tone="ink2" style={{ flexShrink: 1 }}>
          {pr.kind ? `${pr.title} · ${pr.kind}` : pr.title}
        </Body>
      </View>
      <Figure value={pr.figure.value} unit={pr.figure.unit} times={pr.figure.times} size="current" style={{ marginTop: 14, marginBottom: 10 }} />
      {pr.was ? (
        <Body size="secondary" tone="ink3">
          {pr.was}
        </Body>
      ) : null}
    </View>
  )
}

function PrRow({ pr }: { pr: PrView }) {
  const { palette } = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 44,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
      }}
    >
      <PrTag />
      <View style={{ flex: 1 }}>
        <Body size="secondary" numberOfLines={1}>
          {pr.kind ? `${pr.title} · ${pr.kind}` : pr.title}
        </Body>
        {pr.was ? (
          <Body size="secondary" tone="ink3">
            {pr.was}
          </Body>
        ) : null}
      </View>
      <Figure value={pr.figure.value} unit={pr.figure.unit} times={pr.figure.times} size="list" />
    </View>
  )
}

export function FinishScreen({ sessionId, onDone }: { sessionId: string; onDone: () => void }) {
  const f = useFinish(sessionId)
  const [perExercise, setPerExercise] = useState(false)
  const { session, units } = f

  if (!session) {
    return (
      <Screen mode="theme">
        <View style={{ height: 44, justifyContent: 'center' }}>
          <Label tone="ink">{f.missing ? 'Session not found' : 'Finished'}</Label>
        </View>
        {f.missing ? (
          <Slab label="Back" figure={{ value: 'Today' }} onPress={onDone} />
        ) : null}
      </Screen>
    )
  }

  const stats = recapStats(session, units)
  const prs = prViews(session, units)
  const [hero, ...rest] = prs
  const checkin = checkinTarget({ sessionFeel: f.sessionFeel ?? null, exerciseFeel: f.exerciseFeel, exercises: session.exercises })

  return (
    <Screen
      mode="theme"
      scroll
      footer={<Slab label={slabLabel({ kind: 'save' })} figure={{ value: 'Done' }} onPress={onDone} />}
    >
      <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Label tone="ink">{finishedAtText(session.completedAt)}</Label>
        <Body size="secondary" tone="ink3">
          {dayText(session.completedAt)}
        </Body>
      </View>
      <Body size="title" style={{ marginTop: 12, marginBottom: 18 }}>
        {session.name}
      </Body>

      <View style={{ flexDirection: 'row' }}>
        <StatsRule />
        <Stat first value={stats.time.value} label={stats.time.label} />
        <Stat value={stats.sets.value} label={stats.sets.label} />
        <Stat value={stats.third.value} label={stats.third.label} />
      </View>

      {hero ? (
        <HairBottom>
          <PrHero pr={hero} />
          {rest.map((p) => (
            <PrRow key={p.id} pr={p} />
          ))}
        </HairBottom>
      ) : null}

      <View style={{ paddingTop: 16 }}>
        <Label>How did that feel?</Label>
        <View style={{ marginTop: 10 }}>
          <Cells<FeelValue>
            options={checkInOptions}
            value={f.sessionFeel}
            onChange={f.setSessionFeel}
            accessibilityLabel="How did that feel"
          />
        </View>

        {feelNote(f.sessionFeel) ? (
          <Body size="secondary" tone="ink2" style={{ marginTop: 14 }}>
            {feelNote(f.sessionFeel)}
          </Body>
        ) : null}

        {f.coached && checkin ? <CheckinLine key={checkinKey(checkin)} sessionId={sessionId} target={checkin} units={units.weightUnit === 'lb' ? 'lb' : 'kg'} /> : null}

        {f.coached ? (
          <View style={{ marginTop: 20 }}>
            <Label>Next time</Label>
            {f.nextTime === null ? null : f.nextTime.length ? (
              f.nextTime.map((t) => (
                <Body key={t} size="secondary" tone="flock" style={{ marginTop: 8 }}>
                  {t}
                </Body>
              ))
            ) : (
              <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>
                Nothing changes. The plan stays as written.
              </Body>
            )}
            {ASK_COACH_ENABLED ? (
              <View style={{ minHeight: 44, justifyContent: 'center', marginTop: 4 }}>
                <AskCoachEntry variant="link" from="finish" sessionId={sessionId} prompt={f.nextTime?.length ? 'Why these changes?' : 'Ask about this session'} />
              </View>
            ) : null}
          </View>
        ) : null}

        {session.exercises.length > 1 ? (
          <View style={{ marginTop: 20 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: perExercise }}
              onPress={() => setPerExercise((v) => !v)}
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <Label tone="ink2">{perExercise ? 'Hide exercise ratings' : 'Rate each exercise'}</Label>
            </Pressable>
            {perExercise
              ? session.exercises.map((e) => (
                  <View key={e.id} style={{ paddingVertical: 8, gap: 8 }}>
                    <Body size="secondary" tone="ink2">
                      {e.exerciseName}
                    </Body>
                    <Segmented
                      options={feelOptions}
                      value={(f.exerciseFeel[e.id] ?? '') as FeelValue}
                      onChange={(v) => f.setExerciseFeel(e.id, v)}
                      accessibilityLabel={`${e.exerciseName}, how did it feel`}
                    />
                  </View>
                ))
              : null}
          </View>
        ) : null}
      </View>
    </Screen>
  )
}

function StatsRule() {
  const { palette } = useTheme()
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderColor: palette.hair,
      }}
    />
  )
}

function HairBottom({ children }: { children: React.ReactNode }) {
  const { palette } = useTheme()
  return <View style={{ borderBottomWidth: 1, borderBottomColor: palette.hair }}>{children}</View>
}
