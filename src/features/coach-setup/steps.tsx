// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The five questions of coach setup as plain controls. Each takes the draft and reports a change, and
// holds no state of its own beyond what is open on screen, so setup, "change" from the program view and the block
// review's retest all reuse them. Direction-A kit only.
import { useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Body, Egg, Label, Pill, Segmented, useTheme } from '@/ui'
import { NumField } from '@/features/plans/parts'
import type { Archetype, BodyArea, Equipment, Level } from '../../coach/types'
import {
  applyPreset, hasBenchmarkInput, presetOf, setLimit, toggleEquipment, type Benchmarks, type SetupDraft,
} from './draft'
import {
  AREAS, AREA_LABEL, DAY_CHOICES, EQUIPMENT_CHIPS, EQUIPMENT_LABEL, EQUIPMENT_PRESETS, GOALS, LEVELS, WEEKDAY_LETTERS, WEEKDAY_LONG,
  goalHasRuns, minuteOptions,
} from './labels'
import type { StepId } from './flow'

export type QuestionId = Exclude<StepId, 'summary'>

export const STEP_COPY: Record<QuestionId, { title: string; sub?: string }> = {
  goal: { title: 'What are you training for?', sub: 'Tap one to continue.' },
  equipment: { title: 'What can you use?', sub: 'Pick a set, then add or remove anything.' },
  time: { title: 'How much time do you have?', sub: 'Days a week and minutes a session.' },
  limits: { title: 'Anything to go easy on?', sub: 'Tap once for careful, twice to avoid, again to clear.' },
  level: { title: 'Where are you now?' },
}

export function StepHead({ step, hint }: { step: QuestionId; hint?: string }) {
  const c = STEP_COPY[step]
  return (
    <View style={{ paddingTop: 20, paddingBottom: 12 }}>
      <Body size="title" accessibilityRole="header">
        {c.title}
      </Body>
      {c.sub ? (
        <Body size="secondary" tone="ink2" style={{ marginTop: 8 }}>
          {c.sub}
        </Body>
      ) : null}
      {hint ? (
        <Body size="secondary" tone="ink3" style={{ marginTop: 4 }}>
          {hint}
        </Body>
      ) : null}
    </View>
  )
}

/** A 64 dp hairline row that carries its state as an egg: hollow or filled. */
function ChoiceRow({ title, sub, selected, onPress }: { title: string; sub?: string; selected: boolean; onPress: () => void }) {
  const { palette } = useTheme()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={sub ? `${title}. ${sub}` : title}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 10,
        borderTopWidth: 1,
        borderTopColor: palette.hair2,
        backgroundColor: pressed ? palette.hair2 : 'transparent',
      })}
    >
      <View style={{ flex: 1 }}>
        <Body strong={selected}>{title}</Body>
        {sub ? (
          <Body size="secondary" tone="ink3">
            {sub}
          </Body>
        ) : null}
      </View>
      <Egg state={selected ? 'done' : 'planned'} size={24} />
    </Pressable>
  )
}

function Wrap({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>
}

/** A selectable pill: inverted ink when on. The state is also in the screen reader label. */
function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return <Pill label={label} height={44} inverted={on} onPress={onPress} accessibilityLabel={`${label}, ${on ? 'selected' : 'not selected'}`} />
}

// ---- 1 Goal ---------------------------------------------------------------------------------------------------------

export function GoalStep({ value, onPick }: { value: Archetype; onPick: (a: Archetype) => void }) {
  return (
    <View accessibilityRole="radiogroup">
      {GOALS.map((g) => (
        <ChoiceRow key={g.value} title={g.title} sub={g.sub} selected={g.value === value} onPress={() => onPick(g.value)} />
      ))}
    </View>
  )
}

// ---- 2 Equipment ----------------------------------------------------------------------------------------------------

export function EquipmentStep({ value, onChange }: { value: Equipment[]; onChange: (e: Equipment[]) => void }) {
  const preset = presetOf(value)
  return (
    <View style={{ gap: 24 }}>
      <Wrap>
        {EQUIPMENT_PRESETS.map((p) => (
          <Choice key={p.id} label={p.label} on={preset === p.id} onPress={() => onChange(applyPreset(p.id))} />
        ))}
        {/* the suggested or hand-picked set matches no preset: say so instead of showing nothing selected */}
        {preset === null && value.some((e) => e !== 'none') ? <Choice label="Custom" on onPress={() => undefined} /> : null}
      </Wrap>
      <View style={{ gap: 12 }}>
        <Label>Anything else</Label>
        <Wrap>
          {EQUIPMENT_CHIPS.map((e) => (
            <Choice key={e} label={EQUIPMENT_LABEL[e]} on={value.includes(e)} onPress={() => onChange(toggleEquipment(value, e))} />
          ))}
        </Wrap>
      </View>
    </View>
  )
}

// ---- 3 Time ---------------------------------------------------------------------------------------------------------

export function TimeStep({
  days, minutes, preferredDays, onChange,
}: {
  days: SetupDraft['daysPerWeek']
  minutes: number
  preferredDays: number[]
  onChange: (p: Partial<Pick<SetupDraft, 'daysPerWeek' | 'minutes' | 'preferredDays'>>) => void
}) {
  const togglePreferred = (i: number) =>
    onChange({ preferredDays: preferredDays.includes(i) ? preferredDays.filter((d) => d !== i) : [...preferredDays, i].sort((a, b) => a - b) })
  return (
    <View style={{ gap: 28 }}>
      <View style={{ gap: 10 }}>
        <Label>Days a week</Label>
        <Segmented
          accessibilityLabel="Days a week"
          options={DAY_CHOICES.map((d) => ({ value: String(d), label: String(d) }))}
          value={String(days)}
          onChange={(v) => onChange({ daysPerWeek: Number(v) as SetupDraft['daysPerWeek'] })}
        />
      </View>
      <View style={{ gap: 10 }}>
        <Label>Minutes a session</Label>
        <Segmented
          accessibilityLabel="Minutes a session"
          options={minuteOptions(minutes).map((m) => ({ value: String(m), label: String(m) }))}
          value={String(minutes)}
          onChange={(v) => onChange({ minutes: Number(v) })}
        />
      </View>
      <View style={{ gap: 10 }}>
        <Label>Preferred days, if you have them</Label>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {WEEKDAY_LETTERS.map((l, i) => (
            <View key={i} style={{ flex: 1 }}>
              <Pill
                label={l}
                height={44}
                inverted={preferredDays.includes(i)}
                onPress={() => togglePreferred(i)}
                accessibilityLabel={`${WEEKDAY_LONG[i]}, ${preferredDays.includes(i) ? 'selected' : 'not selected'}`}
                style={{ paddingHorizontal: 0, width: '100%' }}
              />
            </View>
          ))}
        </View>
        <Body size="secondary" tone="ink3">
          Leave them all off and the coach spreads the days.
        </Body>
      </View>
    </View>
  )
}

// ---- 4 Limits -------------------------------------------------------------------------------------------------------

export function LimitsStep({ value, onChange }: { value: SetupDraft['limits']; onChange: (l: SetupDraft['limits']) => void }) {
  const none = !AREAS.some((a) => value[a])
  return (
    <View style={{ gap: 16 }}>
      <Wrap>
        {AREAS.map((a: BodyArea) => {
          const v = value[a]
          return (
            <Pill
              key={a}
              label={v ? `${AREA_LABEL[a]} · ${v}` : AREA_LABEL[a]}
              height={44}
              inverted={v === 'avoid'}
              onPress={() => onChange(setLimit(value, a))}
              accessibilityLabel={`${AREA_LABEL[a]}, ${v ?? 'no limit'}`}
            />
          )
        })}
      </Wrap>
      <Body size="secondary" tone="ink3">
        {none ? 'Nothing set. The coach plans without limits.' : 'Careful keeps the load lower. Avoid leaves it out.'}
      </Body>
    </View>
  )
}

// ---- 5 Level --------------------------------------------------------------------------------------------------------

type BenchKey = keyof Benchmarks

const BENCH_FIELDS: { key: BenchKey; label: string; unit?: string }[] = [
  { key: 'pushUps', label: 'Push-ups' },
  { key: 'pullUps', label: 'Pull-ups' },
  { key: 'plankSec', label: 'Plank', unit: 'sec' },
  { key: 'squatReps', label: 'Squats' },
]

export function LevelStep({
  draft, onChange,
}: {
  draft: SetupDraft
  onChange: (p: Partial<Pick<SetupDraft, 'level' | 'benchmarks' | 'run'>>) => void
}) {
  const { palette } = useTheme()
  const [open, setOpen] = useState(() => hasBenchmarkInput(draft))
  const runs = goalHasRuns(draft.archetype)
  const bench = (key: BenchKey, v: number | undefined) => {
    const next = { ...draft.benchmarks }
    if (v) next[key] = Math.min(500, v)
    else delete next[key]
    onChange({ benchmarks: next })
  }
  const run = (key: 'continuousMin' | 'weeklyMin', v: number | undefined) => {
    const next = { ...draft.run }
    if (v) next[key] = Math.min(key === 'weeklyMin' ? 600 : 240, v)
    else delete next[key]
    onChange({ run: next })
  }
  return (
    <View>
      <View accessibilityRole="radiogroup">
        {LEVELS.map((l: { value: Level; title: string; sub: string }) => (
          <ChoiceRow key={l.value} title={l.title} sub={l.sub} selected={l.value === draft.level} onPress={() => onChange({ level: l.value })} />
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{
          minHeight: 64,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderTopWidth: 1,
          borderTopColor: palette.hair2,
        }}
      >
        <View style={{ flex: 1 }}>
          <Body>Add benchmarks (1 min)</Body>
          <Body size="secondary" tone="ink3">
            Optional. The most you can do in one set.
          </Body>
        </View>
        <Label tone="ink2">{open ? 'Hide' : 'Add'}</Label>
      </Pressable>
      {open ? (
        <View style={{ gap: 20, paddingTop: 8, paddingBottom: 16 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
            {BENCH_FIELDS.map((f) => (
              <NumField key={f.key} label={f.label} unit={f.unit} kind="int" width={140} value={draft.benchmarks[f.key]} onChange={(v) => bench(f.key, v)} />
            ))}
          </View>
          {runs ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
              <NumField label="Longest run" unit="min" kind="int" width={140} value={draft.run.continuousMin} onChange={(v) => run('continuousMin', v)} />
              <NumField label="Running a week" unit="min" kind="int" width={140} value={draft.run.weeklyMin} onChange={(v) => run('weeklyMin', v)} />
            </View>
          ) : null}
          <Body size="secondary" tone="ink3">
            Skip anything you do not know. The coach starts from your level.
          </Body>
        </View>
      ) : null}
    </View>
  )
}
