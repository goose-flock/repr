// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The program view: your goal, where you are in the block, four week strips, this week day by day with
// the coach's one sentence for each, and one pill to change the plan. Read-only: there is no way to edit sets, reps or
// weights here, on purpose.
import { useCallback, useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Body, Egg, Label, Pill, Screen, Slab, gutter, target, useTheme } from '@/ui'
import { BackIcon } from '@goose/ui-native'
import { useRepos } from '@/app/_db'
import { useCoach } from '@/features/coach/useCoach'
import { AskCoachEntry } from '@/features/honk/AskCoachEntry'
import { deviceUtcOffset } from '../../coach'
import type { Program } from '../../coach/types'
import { draftFromProgram } from '../coach-setup/draft'
import { ChangeSheet, type ChangeChoice } from './ChangeSheet'
import { DaySheet } from './DaySheet'
import { buildProgramView, dayDetail, type DayDetail, type DayRow, type ProgramView, type StripView } from './model'
import type { DistanceUnit, WeightUnit } from './format'

interface Loaded {
  program: Program
  view: ProgramView
  units: { weight: WeightUnit; distance: DistanceUnit }
}

// The theme comes from the Screen, so these small parts read it from inside it (not from the screen component itself).
function BackBar({ onBack }: { onBack: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ minHeight: target.min + 8, justifyContent: 'center', paddingTop: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={8} style={{ minHeight: target.min, minWidth: target.min, justifyContent: 'center' }}>
        <BackIcon size={20} color={palette.ink} />
      </Pressable>
    </View>
  )
}

function Toast({ text }: { text: string }) {
  const { palette } = useTheme()
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: palette.raise, borderWidth: 1, borderColor: palette.hair2, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', marginTop: 4 }}>
      <Body size="secondary">{text}</Body>
    </View>
  )
}

const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

function StripRows({ strips }: { strips: StripView[] }) {
  const { palette } = useTheme()
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ width: 88 }} />
        <View style={{ flex: 1, flexDirection: 'row' }}>
          {WEEKDAY_LETTERS.map((l, i) => (
            <View key={i} style={{ flex: 1, alignItems: 'center' }}>
              <Label tone="ink3">{l}</Label>
            </View>
          ))}
        </View>
      </View>
      {strips.map((s) => (
        <View key={s.week} accessibilityLabel={`${s.title}${s.kind === 'deload' ? ', easy week' : ''}${s.current ? ', this week' : ''}`} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 88 }}>
            <Label tone={s.current ? 'ink' : 'ink3'} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{s.title}</Label>
            {s.kind === 'deload' ? <Label tone="ink3" style={{ marginTop: 2 }} numberOfLines={1}>Easy</Label> : null}
          </View>
          <View style={{ flex: 1, flexDirection: 'row' }}>
            {s.days.map((d, i) => (
              <View key={i} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 28 }}>
                {d.state === 'rest' ? (
                  <View style={{ width: 8, height: 1.5, backgroundColor: palette.hair }} />
                ) : (
                  <Egg state={d.state} size={s.current ? 20 : 18} app={d.run ? 'runr' : undefined} />
                )}
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  )
}

function DayRows({ rows, onOpen }: { rows: DayRow[]; onOpen: (r: DayRow) => void }) {
  const { palette } = useTheme()
  return (
    <View>
      {rows.map((r) => {
        const rest = r.type === 'rest'
        return (
          <Pressable
            key={r.weekday}
            accessibilityRole="button"
            accessibilityLabel={`${r.weekdayShort}. ${r.title}${r.minutes ? `, ${r.minutes} minutes` : ''}${r.done ? ', done' : ''}${r.today ? ', today' : ''}`}
            onPress={() => onOpen(r)}
            style={({ pressed }) => ({
              minHeight: rest ? 48 : 72,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 10,
              borderTopWidth: 1,
              borderTopColor: palette.hair2,
              backgroundColor: pressed ? palette.hair2 : 'transparent',
            })}
          >
            <Label tone={r.today ? 'ink' : 'ink3'} style={{ width: 48 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {r.weekdayShort}
            </Label>
            <View style={{ flex: 1 }}>
              <Body tone={rest ? 'ink3' : 'ink'} strong={r.today && !rest}>
                {r.title}
              </Body>
              {r.why && !rest ? (
                <Body size="secondary" tone="flock" style={{ marginTop: 2 }}>
                  {r.why}
                </Body>
              ) : null}
            </View>
            {r.minutes && !rest ? (
              <Label tone="ink2">{r.minutes} min</Label>
            ) : null}
            {r.done ? <Egg state="done" size={18} app={r.type === 'run' ? 'runr' : undefined} /> : r.today ? <Egg state="now" size={18} app={r.type === 'run' ? 'runr' : undefined} /> : null}
          </Pressable>
        )
      })}
    </View>
  )
}

export function ProgramScreen() {
  const params = useLocalSearchParams<{ toast?: string }>()
  const router = useRouter()
  const repos = useRepos()
  const coach = useCoach()
  const [data, setData] = useState<Loaded | null | 'none'>(null)
  const [detail, setDetail] = useState<DayDetail | null>(null)
  const [linkable, setLinkable] = useState<ReadonlySet<string>>(new Set())
  const [changing, setChanging] = useState(false)
  const [toast, setToast] = useState(params.toast === 'started' ? 'Week 1 starts today.' : null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  useFocusEffect(
    useCallback(() => {
      let live = true
      ;(async () => {
        const program = await coach.program()
        if (!live) return
        if (!program) {
          setData('none')
          return
        }
        const settings = await repos.profile.getSettings()
        const sessions = (await repos.sessions.coached()).filter((s) => s.completedAt !== undefined)
        // Runs the user reported by hand are kept by the coach under this key. Read only, tolerant.
        const raw = await repos.kv.get<unknown>('coach.runs', [])
        const runAts = Array.isArray(raw) ? raw.map((r) => (r as { at?: unknown })?.at).filter((a): a is number => typeof a === 'number') : []
        const view = buildProgramView(program, { now: Date.now(), offset: deviceUtcOffset, sessionAts: sessions.map((s) => s.startedAt), runAts })
        if (live) setData({ program, view, units: { weight: settings.weightUnit, distance: settings.distanceUnit } })
      })().catch(() => live && setData('none'))
      return () => {
        live = false
      }
    }, [coach, repos]),
  )

  const openDay = async (r: DayRow) => {
    if (data === null || data === 'none') return
    const d = dayDetail(r.day, data.units)
    const ids = [...new Set(d.items.map((i) => i.exerciseId))]
    const have = await Promise.all(ids.map((id) => repos.exercises.get(id).then((e) => !!e).catch(() => false)))
    setLinkable(new Set(ids.filter((_, i) => have[i])))
    setDetail(d)
  }

  const choose = (c: ChangeChoice) => {
    setChanging(false)
    router.push((c === 'restart' ? '/coach/setup' : `/coach/setup?only=${c}`) as never)
  }

  const back = () => (router.canGoBack() ? router.back() : router.replace('/' as never))
  const header = <BackBar onBack={back} />

  if (data === null) return <Screen mode="theme" app="repr">{null}</Screen>

  if (data === 'none') {
    return (
      <Screen
        mode="theme"
        app="repr"
        footer={<Slab label="No program yet" figure={{ value: 'Set up your coach' }} onPress={() => router.replace('/coach/setup' as never)} />}
      >
        {header}
        <Body size="title" style={{ marginTop: 12 }}>
          Your program
        </Body>
        <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>
          A few taps and the coach builds your first block.
        </Body>
      </Screen>
    )
  }

  const { view } = data
  return (
    <Screen mode="theme" app="repr" scroll>
      {header}
      {toast ? <Toast text={toast} /> : null}
      <View style={{ paddingTop: 16 }}>
        <Label>Your program</Label>
        <Body size="title" style={{ marginTop: 8 }} accessibilityRole="header">
          {view.goal}
        </Body>
        {view.goalSub ? (
          <Body size="secondary" tone="ink2" style={{ marginTop: 4 }}>
            {view.goalSub}
          </Body>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
          <Label tone="ink" numberOfLines={1}>{view.weekKindLabel ? `${view.heading} · ${view.weekKindLabel}` : view.heading}</Label>
        </View>
      </View>

      <View style={{ marginTop: 20 }}>
        <StripRows strips={view.strips} />
      </View>

      <View style={{ marginTop: 28 }}>
        <Label>This week</Label>
        <View style={{ marginTop: 8 }}>
          <DayRows rows={view.rows} onOpen={(r) => void openDay(r)} />
        </View>
      </View>

      <Body size="secondary" tone="ink3" style={{ marginTop: 20 }}>
        {view.nextBlockLine}
      </Body>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 24, paddingBottom: gutter }}>
        <Pill label="Change the plan" height={44} onPress={() => setChanging(true)} />
        <AskCoachEntry variant="pill" from="program" />
      </View>

      <DaySheet
        detail={detail}
        linkable={linkable}
        onClose={() => setDetail(null)}
        onOpenExercise={(id) => {
          setDetail(null)
          router.push(`/exercise/${id}` as never)
        }}
      />
      <ChangeSheet visible={changing} current={draftFromProgram(data.program)} onClose={() => setChanging(false)} onChoose={choose} />
    </Screen>
  )
}
