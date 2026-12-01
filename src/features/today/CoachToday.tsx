// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { Body, Cells, Egg, Label, Pill, Segmented, checkInOptions, fontFamily, useTheme, Sheet, type FeelValue } from '@/ui'
import type { Equipment } from '@/coach/types'
import { equipmentWord, runName, sessionTitle } from '@/coach/ext/describe'
import type { RunReport, SwapOption, TodayView, WeekTurn } from '@/coach/m2'
import { useCoach } from '@/features/coach/useCoach'
import { AskCoachEntry } from '@/features/honk/AskCoachEntry'
import type { Unit } from './format'
import {
  MINUTE_CHOICES, RUN_MINUTE_CHOICES, READINESS_LABELS, effortCue, itemLines, nextLineText, planEquipment, planStats, readinessOf, weekCardLine, weekHeader,
} from './coachToday'
import { Hairline, Stats } from './parts'

const hero = { fontFamily: fontFamily.numBold, fontSize: 60, lineHeight: 54, letterSpacing: -1.5 } as const

function Hero({ label, title, why, onLabel }: { label: ReactNode; title: string; why?: string; onLabel?: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ paddingTop: 28, paddingBottom: 18 }}>
      <Pressable accessibilityRole={onLabel ? 'button' : undefined} onPress={onLabel} disabled={!onLabel} style={{ minHeight: 28, justifyContent: 'center' }}>
        <Label>{label}</Label>
      </Pressable>
      <Body size="title" color={palette.ink} style={{ ...hero, marginTop: 8 }} accessibilityRole="header">{title}</Body>
      {why ? <Body size="body" tone="flock" style={{ marginTop: 14 }}>{why}</Body> : null}
    </View>
  )
}

function Changes({ view }: { view: TodayView }) {
  const lines = view.changes.filter((c) => c !== view.why)
  if (!lines.length) return null
  return (
    <View style={{ marginBottom: 12, gap: 4 }}>
      {lines.map((c) => <Body key={c} size="secondary" tone="ink2">{c}</Body>)}
    </View>
  )
}

function NextLine({ view }: { view: TodayView }) {
  const t = nextLineText(view)
  return t ? <Body size="secondary" tone="ink3" style={{ marginTop: 12 }}>{t}</Body> : null
}

// ------------------------------------------------------------------ the days

export function SessionDay({ view, unit, onProgram, readiness, alternatives, onSwap }: {
  view: TodayView & { day: { kind: 'session' } }; unit: Unit; onProgram: () => void; readiness: ReactNode; alternatives: ReactNode
  /** One tap on an exercise row: swap this exercise (the engine's own options). */
  onSwap?: (moveId: string) => void
}) {
  const plan = view.day.plan
  const lines = itemLines(plan, unit)
  const workMoves = plan.items.filter((i) => i.role !== 'warmup').map((i) => i.moveId)
  const { palette } = useTheme()
  return (
    <>
      <Hero label={`${weekHeader(view)}${view.weekKind === 'deload' ? ' · easy week' : ''} ›`} onLabel={onProgram} title={planTitle(view)} why={view.why} />
      <Changes view={view} />
      <Stats stats={planStats(plan)} />
      <View style={{ marginTop: 8 }}>
        {lines.map((l, i) => (
          <View key={l.index}>
            {i ? <Hairline /> : null}
            <Pressable
              accessibilityRole={onSwap ? 'button' : undefined}
              accessibilityLabel={onSwap ? `${l.title}, ${l.detail}. Swap this exercise` : undefined}
              disabled={!onSwap}
              onPress={() => workMoves[i] && onSwap?.(workMoves[i]!)}
              style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}
            >
              <Label style={{ width: 30 }}>{String(l.index).padStart(2, '0')}</Label>
              <View style={{ flex: 1 }}>
                <Body tone="ink2">{l.title}</Body>
                <Body size="secondary" tone="ink3">{l.detail}</Body>
              </View>
              {onSwap ? <Label tone="ink3">Swap</Label> : null}
            </Pressable>
          </View>
        ))}
      </View>
      <View style={{ marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: palette.hair2 }}>{readiness}</View>
      <View style={{ marginTop: 20 }}>{alternatives}</View>
    </>
  )
}

function planTitle(view: TodayView): string {
  if (view.day.kind !== 'session') return ''
  return view.generated || view.day.plan.source === 'generated' ? 'Guided workout' : sessionTitle(view.day.plan)
}

export function RunDay({ view, onProgram, onStrength, onMinutes, onRan, askVisible = true }: {
  view: TodayView & { day: { kind: 'run' } }; onProgram: () => void; onStrength: () => void; onMinutes?: () => void
  /** With runr installed the slab says "Start in Runr"; this keeps "I ran it" one tap away for a run done without it. */
  onRan?: () => void
  askVisible?: boolean
}) {
  const r = view.day.run
  const min = Math.round(r.durationSec / 60)
  const pace = r.paceSecPerKm ? `${fmtPace(r.paceSecPerKm[0])}–${fmtPace(r.paceSecPerKm[1])} per km` : undefined
  return (
    <>
      <Hero label={`${weekHeader(view)} ›`} onLabel={onProgram} title={runName(r)} why={view.why} />
      <Changes view={view} />
      <Stats stats={[{ value: String(min), label: 'min' }, { value: `Z${r.zone}`, label: 'zone' }, ...(pace ? [{ value: pace, label: 'pace' }] : [])]} />
      {/* A beginner with no benchmark run has no pace to show: say how it should feel instead. */}
      {pace ? null : <Body size="secondary" tone="ink2" style={{ marginTop: 10 }}>{effortCue(r.zone)}</Body>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 24 }}>
        {onMinutes && min > Math.min(...RUN_MINUTE_CHOICES) ? <Pill height={44} label="Short on time" onPress={onMinutes} /> : null}
        {onRan ? <Pill height={44} label="I ran it" accessibilityLabel="I ran it without Runr" onPress={onRan} /> : null}
        <Pill height={44} label="Strength instead" onPress={onStrength} />
        {askVisible ? <AskCoachEntry variant="pill" from="today" /> : null}
      </View>
    </>
  )
}

const fmtPace = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`

export function RestDay({ view, onProgram, onTrain }: { view: TodayView; onProgram: () => void; onTrain?: () => void }) {
  return (
    <>
      <Hero label={`${weekHeader(view)} ›`} onLabel={onProgram} title="Rest" why={view.why} />
      {/* the why may already name the next day ("; tomorrow is next"): say it once */}
      {restWhyNamesNext(view) ? null : <NextLine view={view} />}
      {onTrain ? (
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 24 }}>
          <Pill height={44} label="Train anyway" onPress={onTrain} />
        </View>
      ) : null}
    </>
  )
}

function restWhyNamesNext(view: TodayView): boolean {
  const why = (view.why ?? '').toLowerCase()
  const n = view.next
  return /\bnext\b|tomorrow/.test(why) || (!!n && !!n.title && why.includes(n.title.toLowerCase()))
}

export function DoneDay({ view, name, onRecap }: { view: TodayView; name: string; onRecap: () => void }) {
  return (
    <>
      <Hero label="Done" title={name} />
      {view.doneSentences.length ? (
        <View style={{ gap: 8 }}>
          {view.day.kind === 'run' ? null : <Label>Next time</Label>}
          {view.doneSentences.map((t) => <Body key={t} tone="flock">{t}</Body>)}
        </View>
      ) : <Body size="secondary" tone="ink2">Nothing changes next time. The plan stays as written.</Body>}
      <NextLine view={view} />
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 24 }}>
        <Pill height={44} label="See recap" onPress={onRecap} />
      </View>
    </>
  )
}

// ------------------------------------------------------------ ready and ways to change

export function Readiness({ view, onPick }: { view: TodayView; onPick: (n: 1 | 2 | 3 | 4 | 5) => void }) {
  const value = readinessOf(view)
  return (
    <View>
      <Label>How do you feel?</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', marginTop: 8 }}>
        {READINESS_LABELS.map((label, i) => {
          const n = (i + 1) as 1 | 2 | 3 | 4 | 5
          const on = value !== undefined && n <= value
          return (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityLabel={`${n} of 5, ${label}`}
              accessibilityState={{ selected: value === n }}
              onPress={() => onPick(n)}
              style={{ flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <Egg state={on ? 'done' : 'planned'} size={24} />
            </Pressable>
          )
        })}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Label tone="ink3">{READINESS_LABELS[0]}</Label>
        <Label tone="ink3">{READINESS_LABELS[4]}</Label>
      </View>
    </View>
  )
}

export function Alternatives({ view, onMinutes, onWithout, onBeatUp, askVisible = true }: {
  view: TodayView & { day: { kind: 'session' } }; onMinutes: () => void; onWithout: () => void; onBeatUp: () => void; askVisible?: boolean
}) {
  const equipment = planEquipment(view.day.plan)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {view.day.plan.estMin > Math.min(...MINUTE_CHOICES) ? <Pill height={44} label="Short on time" onPress={onMinutes} /> : null}
      {equipment.length ? <Pill height={44} label={equipment.length === 1 ? `No ${equipmentWord(equipment[0]!)}` : 'No …'} accessibilityLabel="Some equipment is missing today" onPress={onWithout} /> : null}
      <Pill height={44} label="Feeling beat up" onPress={onBeatUp} />
      {askVisible ? <AskCoachEntry variant="pill" from="today" /> : null}
    </View>
  )
}

export function MinutesSheet({ visible, onClose, onPick, current, choices = MINUTE_CHOICES }: {
  visible: boolean; onClose: () => void; onPick: (m: number) => void; current: number; choices?: readonly number[]
}) {
  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <Label>How long do you have?</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        {choices.filter((m) => m < current).map((m) => (
          <Pill key={m} height={56} label={`${m} min`} onPress={() => { onClose(); onPick(m) }} />
        ))}
      </View>
    </Sheet>
  )
}

export function WithoutSheet({ visible, onClose, onPick, options }: { visible: boolean; onClose: () => void; onPick: (e: Equipment[]) => void; options: Equipment[] }) {
  const [chosen, setChosen] = useState<Equipment[]>([])
  const { palette } = useTheme()
  const toggle = (e: Equipment) => setChosen((c) => (c.includes(e) ? c.filter((x) => x !== e) : [...c, e]))
  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <Label>What is missing today?</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        {options.map((e) => {
          const on = chosen.includes(e)
          return (
            <Pressable
              key={e}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => toggle(e)}
              style={{ height: 56, paddingHorizontal: 20, borderRadius: 28, borderWidth: 1, borderColor: palette.hair, backgroundColor: on ? palette.invBg : 'transparent', justifyContent: 'center' }}
            >
              <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 15, color: on ? palette.invFg : palette.ink }}>{`No ${equipmentWord(e)}`}</Text>
            </Pressable>
          )
        })}
      </View>
      {chosen.length ? (
        <View style={{ marginTop: 16, flexDirection: 'row' }}>
          <Pill inverted height={56} label="Swap them out" onPress={() => { const c = chosen; setChosen([]); onClose(); onPick(c) }} />
        </View>
      ) : null}
    </Sheet>
  )
}

/** "Swap this exercise" on Today: the engine's own options for one exercise, for today or for the rest of the block. */
export function TodaySwapSheet({ visible, onClose, moveId, name, exclude, onPick, onSkip }: {
  visible: boolean; onClose: () => void; moveId: string | null; name: string; exclude: string[]; onPick: (o: SwapOption, scope: 'today' | 'block') => void
  /** The one way out when nothing fits. Without it the fallback just closes the sheet ("Keep it as planned"). */
  onSkip?: () => void
}) {
  const coach = useCoach()
  const [scope, setScope] = useState<'today' | 'block'>('today')
  const [options, setOptions] = useState<SwapOption[] | null>(null)
  const { palette } = useTheme()
  const key = `${moveId}|${exclude.join(',')}`
  useEffect(() => {
    if (!visible || !moveId) return
    let live = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptions(null)
    coach.swapOptions(moveId, { exclude }).then((o) => live && setOptions(o), () => live && setOptions([]))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coach, key, visible])
  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <ScrollView style={{ maxHeight: 560 }}>
        <Label>{`Swap ${name}`}</Label>
        {options && options.length > 0 ? (
          <View style={{ marginVertical: 14 }}>
            <Segmented
              accessibilityLabel="How long to swap for"
              options={[{ value: 'today', label: 'Just today' }, { value: 'block', label: 'Rest of the block' }]}
              value={scope}
              onChange={setScope}
            />
          </View>
        ) : <View style={{ height: 14 }} />}
        {options === null ? <Body tone="ink3">Looking for swaps.</Body> : null}
        {options?.length === 0 ? (
          <>
            <Body tone="ink3">Nothing else fits your equipment and limits.</Body>
            <View style={{ flexDirection: 'row', marginTop: 16 }}>
              <Pill inverted height={56} label={onSkip ? 'Skip it today' : 'Keep it as planned'} onPress={() => { onClose(); onSkip?.() }} />
            </View>
          </>
        ) : null}
        {options?.map((o) => (
          <Pressable
            key={o.moveId}
            accessibilityRole="button"
            onPress={() => { onClose(); onPick(o, scope) }}
            style={({ pressed }) => ({ minHeight: 56, justifyContent: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.hair2, backgroundColor: pressed ? palette.hair2 : 'transparent' })}
          >
            <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: palette.ink }}>{o.name}</Text>
            <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3, marginTop: 2 }}>{o.reason}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </Sheet>
  )
}

/** "I ran it": minutes, optional km, how it felt. For a run done without runr; a run from runr reaches the coach by itself and replaces this one. */
export function RunSheet({ visible, onClose, plannedMin, onSave }: { visible: boolean; onClose: () => void; plannedMin: number; onSave: (r: Omit<RunReport, 'at'>) => void }) {
  const { palette } = useTheme()
  const [min, setMin] = useState(String(plannedMin))
  const [km, setKm] = useState('')
  const [feel, setFeel] = useState<FeelValue>('right')
  const minutes = Number(min.replace(',', '.'))
  const dist = Number(km.replace(',', '.'))
  const input = { height: 56, borderWidth: 1, borderColor: palette.hair, paddingHorizontal: 14, fontFamily: fontFamily.numMedium, fontSize: 20, color: palette.ink } as const
  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 520 }}>
        <Label>How did the run go?</Label>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
          <View style={{ flex: 1, gap: 6 }}>
            <Label>Minutes</Label>
            <TextInput accessibilityLabel="Minutes" keyboardType="decimal-pad" value={min} onChangeText={setMin} style={input} />
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Label>Km, optional</Label>
            <TextInput accessibilityLabel="Kilometres, optional" keyboardType="decimal-pad" value={km} onChangeText={setKm} style={input} placeholderTextColor={palette.ink3} placeholder="–" />
          </View>
        </View>
        <View style={{ marginTop: 16 }}>
          <Cells<FeelValue> accessibilityLabel="How it felt" options={checkInOptions} value={feel} onChange={setFeel} height={48} />
        </View>
        <View style={{ marginTop: 20, flexDirection: 'row' }}>
          <Pill
            inverted
            height={56}
            label="Save run"
            onPress={() => {
              if (!(minutes > 0)) return
              onClose()
              onSave({ durationSec: Math.round(minutes * 60), ...(dist > 0 ? { distanceM: Math.round(dist * 1000) } : {}), feel })
            }}
          />
        </View>
      </ScrollView>
    </Sheet>
  )
}

// ---------------------------------------------------------------------- week card

export function WeekCard({ turn, onGotIt, onReview }: { turn: WeekTurn; onGotIt: () => void; onReview: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ marginTop: 16, padding: 16, borderWidth: 1, borderColor: palette.hair, gap: 10 }}>
      <Label>{turn.blockEnded ? 'Block done' : 'Last week'}</Label>
      <Body>{weekCardLine(turn)}</Body>
      {turn.sentences.map((t) => <Body key={t} size="secondary" tone="flock">{t}</Body>)}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
        {turn.blockEnded ? <Pill inverted height={44} label="Block review" onPress={onReview} /> : null}
        <Pill height={44} label="Got it" onPress={onGotIt} />
      </View>
    </View>
  )
}

