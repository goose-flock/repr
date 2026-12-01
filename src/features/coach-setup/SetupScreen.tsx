// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Coach setup: five questions in a horizontal pager, a summary, one slab. Every step has its default
// already selected, so "Next" is always one tap; with the defaults accepted the whole thing is six taps.
//
// Two modes on one route:
//   /coach/setup                 the full flow; "Build my program" calls coach.plan and opens the program
//   /coach/setup?only=<step>     one step alone, prefilled from the program the user has now; its slab asks the coach for
//                                a proposal and shows the proposal card (re-plan from the program view, a retest of
//                                benchmarks from the block review, a row in You)
import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Pressable, ScrollView, View, useWindowDimensions, type ScrollViewInstance } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Body, Egg, Label, Pill, Screen, Slab, gutter, slabColors, target, useTheme } from '@/ui'
import type { ComponentProps } from 'react'
import { BackIcon, ChevronRight } from '@goose/ui-native'
import { useCoach } from '@/features/coach/useCoach'
import { ProposalCard } from '@/features/coach/ProposalCard'
import { useRepos } from '@/app/_db'
import type { ChangeProposal } from '../../coach/m2'
import type { Program } from '../../coach/types'
import { buildProgram } from './build'
import { isOnlyStep, requestFor, type OnlyStep } from './change'
import { BLOCK_LINE, DEFAULT_DRAFT, draftFromProgram, hasBenchmarkInput, summaryLines, type SetupDraft } from './draft'
import { START, STEPS, flowReduce, progressEggs, stepLabel, type FlowAction, type FlowState, type StepId } from './flow'
import { EquipmentStep, GoalStep, LevelStep, LimitsStep, StepHead, TimeStep, type QuestionId } from './steps'
import { suggestSetup } from './suggest'

type Phase = 'edit' | 'proposal'

function Eggs({ step }: { step: StepId }) {
  const kinds = progressEggs(step)
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={stepLabel(step)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
      {kinds.map((k, i) => (
        <Egg key={i} state={k} size={16} label={null} />
      ))}
    </View>
  )
}

function Header({ onBack, step }: { onBack: () => void; step?: StepId }) {
  const { palette } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: target.min + 8, paddingHorizontal: gutter, paddingTop: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={8} style={{ minHeight: target.min, minWidth: target.min, justifyContent: 'center' }}>
        <BackIcon size={20} color={palette.ink} />
      </Pressable>
      {step ? <Eggs step={step} /> : <View />}
      <View style={{ width: target.min }} />
    </View>
  )
}

function Summary({ draft, replaces, error, onJump }: { draft: SetupDraft; replaces: boolean; error: string | null; onJump: (s: QuestionId) => void }) {
  const { palette } = useTheme()
  return (
    <View>
      <View style={{ paddingTop: 20, paddingBottom: 12 }}>
        <Body size="title" accessibilityRole="header">
          Ready to build
        </Body>
        <Body size="secondary" tone="flock" style={{ marginTop: 8 }}>
          {BLOCK_LINE}
        </Body>
      </View>
      {summaryLines(draft).map((l) => (
        <Pressable
          key={l.step}
          accessibilityRole="button"
          accessibilityLabel={`${l.label}: ${l.value}. Change`}
          onPress={() => onJump(l.step)}
          style={({ pressed }) => ({
            minHeight: 64,
            justifyContent: 'center',
            paddingVertical: 10,
            borderTopWidth: 1,
            borderTopColor: palette.hair2,
            backgroundColor: pressed ? palette.hair2 : 'transparent',
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Label>{l.label}</Label>
              <Body style={{ marginTop: 4 }}>{l.value}</Body>
            </View>
            <ChevronRight size={18} color={palette.ink3} />
          </View>
        </Pressable>
      ))}
      <View style={{ borderTopWidth: 1, borderTopColor: palette.hair2, paddingTop: 16, gap: 8 }}>
        {replaces ? (
          <Body size="secondary" tone="ink3">
            This replaces your current program. Your history stays.
          </Body>
        ) : null}
        {error ? (
          <Body size="secondary" tone="warn">
            {error}
          </Body>
        ) : null}
      </View>
    </View>
  )
}

export function SetupScreen() {
  const params = useLocalSearchParams<{ only?: string }>()
  const only: OnlyStep | null = isOnlyStep(params.only) ? params.only : null
  const router = useRouter()
  const repos = useRepos()
  const coach = useCoach()
  const { width } = useWindowDimensions()

  const [draft, setDraft] = useState<SetupDraft | null>(null)
  const [program, setProgram] = useState<Program | null>(null)
  const [flow, setFlow] = useState<FlowState>(START)
  const go = useCallback((a: FlowAction) => setFlow((f) => {
    const r = flowReduce(f, a)
    return r === 'exit' ? f : r
  }), [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('edit')
  const [proposal, setProposal] = useState<ChangeProposal | null>(null)
  const [applied, setApplied] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const pager = useRef<ScrollViewInstance>(null)

  // The draft: the program the user has now when there is one, else what their history suggests.
  useEffect(() => {
    let live = true
    ;(async () => {
      const p = await coach.program().catch(() => null)
      if (!live) return
      setProgram(p)
      if (p) setDraft(draftFromProgram(p))
      else setDraft(await suggestSetup(repos).catch(() => ({ ...DEFAULT_DRAFT })))
    })()
    return () => {
      live = false
    }
  }, [coach, repos])

  // One step alone needs a program to change. Without one, the full setup is the way in.
  useEffect(() => {
    if (only && draft && !program) router.replace('/coach/setup' as never)
  }, [only, draft, program, router])

  const leave = useCallback(() => {
    if (router.canGoBack()) router.back()
    else router.replace('/' as never)
  }, [router])

  const back = useCallback(() => {
    if (only) {
      if (phase === 'proposal' && !applied) {
        setPhase('edit')
        setProposal(null)
        return
      }
      leave()
      return
    }
    const r = flowReduce(flow, { type: 'back' })
    if (r === 'exit') leave()
    else setFlow(r)
  }, [only, phase, applied, flow, leave])

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!only && flow.step === 'goal' && !flow.fromSummary) return false
        if (only && phase === 'edit') return false
        back()
        return true
      })
      return () => sub.remove()
    }, [only, phase, flow, back]),
  )

  // The pager moves to the current step.
  const idx = STEPS.indexOf(flow.step)
  const first = useRef(true)
  useEffect(() => {
    if (only || !draft) return
    pager.current?.scrollTo({ x: idx * width, animated: !first.current })
    first.current = false
  }, [idx, width, only, draft])

  const patch = (p: Partial<SetupDraft>) => setDraft((d) => (d ? { ...d, ...p } : d))
  const next = () => go({ type: 'next' })

  const build = async () => {
    if (!draft || busy) return
    setBusy(true)
    setError(null)
    try {
      await buildProgram({ coach, profile: repos.profile }, draft)
      router.replace('/coach/program?toast=started' as never)
    } catch {
      setError('The program could not be built. Nothing was saved. Try again.')
      setBusy(false)
    }
  }

  const review = async () => {
    if (!draft || !program || !only || busy) return
    setNote(null)
    const req = requestFor(only, draft, program, Date.now())
    if (!req) {
      setNote('Nothing to change.')
      return
    }
    setBusy(true)
    try {
      const r = await coach.propose(req)
      if (r.ok) {
        setProposal(r.proposal)
        setPhase('proposal')
      } else {
        setNote(r.reason)
      }
    } catch {
      setNote('That change could not be prepared. Nothing was changed.')
    } finally {
      setBusy(false)
    }
  }

  if (!draft || (only && !program)) return <Screen mode="theme" app="repr">{null}</Screen>

  const hint = draft.from === 'history' ? 'Suggested from your recent workouts.' : undefined
  const question = (step: QuestionId) => {
    switch (step) {
      case 'goal':
        return (
          <GoalStep
            value={draft.archetype}
            onPick={(a) => {
              patch({ archetype: a })
              if (!only) next()
            }}
          />
        )
      case 'equipment':
        return <EquipmentStep value={draft.equipment} onChange={(equipment) => patch({ equipment })} />
      case 'time':
        return <TimeStep days={draft.daysPerWeek} minutes={draft.minutes} preferredDays={draft.preferredDays} onChange={patch} />
      case 'limits':
        return <LimitsStep value={draft.limits} onChange={(limits) => patch({ limits })} />
      case 'level':
        return <LevelStep draft={draft} onChange={patch} />
    }
  }

  // ---- one step alone -------------------------------------------------------------------------------------------------
  if (only) {
    if (phase === 'proposal' && proposal) {
      return (
        <Screen mode="theme" app="repr" scroll>
          <Header onBack={back} />
          <View style={{ paddingTop: 12, gap: 20 }}>
            <Body size="title" accessibilityRole="header">
              Review the change
            </Body>
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              onApply={async (p) => {
                const r = await coach.apply(p)
                if (r.ok) setApplied(true)
                else if (r.fresh) setProposal(r.fresh)
                return r
              }}
              onDecline={() => {
                setPhase('edit')
                setProposal(null)
              }}
              onUndo={async (p) => {
                const ok = await coach.undo(p.id)
                if (ok) setApplied(false)
                return ok
              }}
            />
            {applied ? <Pill label="Back to program" height={44} inverted onPress={() => router.replace('/coach/program' as never)} /> : null}
          </View>
        </Screen>
      )
    }
    return (
      <Screen
        mode="theme"
        app="repr"
        scroll
        footer={<Slab label="Change" figure={{ value: busy ? 'Working' : 'Review' }} onPress={() => void review()} hint={note ?? undefined} />}
      >
        <Header onBack={back} />
        <StepHead step={only} />
        {question(only)}
      </Screen>
    )
  }

  // ---- the full flow --------------------------------------------------------------------------------------------------
  const slab =
    flow.step === 'goal' ? undefined : flow.step === 'summary' ? (
      <SetupSlab label="Ready" figure={{ value: busy ? 'Building' : 'Build my program' }} onPress={() => void build()} haptic="heavy" />
    ) : (
      <SetupSlab
        label={stepLabel(flow.step)}
        figure={{ value: flow.step === 'level' ? (draft.level || hasBenchmarkInput(draft) ? 'Review' : 'Skip') : 'Next' }}
        onPress={next}
      />
    )

  return (
    <Screen mode="theme" app="repr" footer={slab} style={{ paddingHorizontal: 0 }}>
      <Header onBack={back} step={flow.step} />
      <ScrollView ref={pager} horizontal pagingEnabled scrollEnabled={false} showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
        {STEPS.map((step) => {
          const active = step === flow.step
          return (
            <View
              key={step}
              style={{ width }}
              importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
              accessibilityElementsHidden={!active}
            >
              <ScrollView contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
                {step === 'summary' ? (
                  <Summary
                    draft={draft}
                    replaces={!!program}
                    error={error}
                    onJump={(s) => go({ type: 'jump', step: s })}
                  />
                ) : (
                  <>
                    <StepHead step={step} hint={hint} />
                    {question(step)}
                  </>
                )}
              </ScrollView>
            </View>
          )
        })}
      </ScrollView>
    </Screen>
  )
}

/** A full-bleed slab with a little more room under it: the figure's descenders sat about 8 dp from the gesture bar. */
function SetupSlab(props: ComponentProps<typeof Slab>) {
  const theme = useTheme()
  const c = slabColors(theme.slab, theme.palette, theme.app)
  return (
    <View style={{ backgroundColor: c.bg, paddingBottom: 14 }}>
      <Slab {...props} />
    </View>
  )
}
