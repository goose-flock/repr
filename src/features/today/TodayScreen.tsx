// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Body, Label, Mark, Pill, Screen, Slab, fontFamily, gutter, useTheme } from '@/ui'
import { runMinutes, runName, sessionTitle } from '@/coach/ext/describe'
import { POOL_BY_ID } from '@/coach/pool'
import type { ChangeRequest, TodayConstraint, TodayView } from '@/coach/m2'
import { coachNow, useCoach } from '@/features/coach/useCoach'
import { formatDate, nextLabel } from './format'
import { quickStart, repeatLast, startNext, type TodayModel } from './model'
import { Hairline, Stats, WayIn } from './parts'
import {
  Alternatives, DoneDay, MinutesSheet, Readiness, RestDay, RunDay, RunSheet, SessionDay, TodaySwapSheet, WeekCard, WithoutSheet,
} from './CoachToday'
import { RUN_MINUTE_CHOICES, dismissWeekCard, loadTodayData, planEquipment, startFigure, withoutLabel, type TodayData } from './coachToday'
import { useRepos } from './useRepos'
import { onRunImported } from '@/flock/changed'
import { runrLink } from '@/flock/link'
import { startInRunr } from '@/flock/sync'
import { useRunrInstalled } from '@/flock/useRunrInstalled'
import { ASK_COACH_ENABLED } from '@/honk/consent'

/** Manual program rows as the manual-plan view shows them (a template plan the user built). */
function ManualBody({ m }: { m: TodayModel }) {
  const { palette } = useTheme()
  const n = m.next
  return (
    <>
      <View style={{ paddingTop: 28, paddingBottom: 18 }}>
        <Label>{m.program ? nextLabel(m.program) : 'Next'}</Label>
        <Body
          size="title"
          color={palette.ink}
          style={{ fontFamily: fontFamily.numBold, fontSize: 60, lineHeight: 54, letterSpacing: -1.5, marginTop: 12 }}
          accessibilityRole="header"
        >
          {n ? n.title : 'Nothing planned'}
        </Body>
      </View>

      {n && n.stats.length ? <Stats stats={n.stats} /> : null}

      {n ? (
        <View style={{ marginTop: 8 }}>
          {n.lines.map((l, i) => (
            <View key={l.index}>
              {i ? <Hairline /> : null}
              <View style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                <Label style={{ width: 30 }}>{String(l.index).padStart(2, '0')}</Label>
                <View style={{ flex: 1 }}>
                  <Body tone="ink2">{l.title}</Body>
                  <Body size="secondary" tone="ink3">{l.detail}</Body>
                </View>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {m.later.length ? (
        <View style={{ marginTop: 20 }}>
          <Label>Later this week</Label>
          {m.later.map((l) => (
            <View key={l.key} style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderBottomColor: palette.hair2 }}>
              <Body size="secondary" tone="ink2" style={{ flexShrink: 1 }}>{l.label}</Body>
              <Body size="secondary" tone="ink3">{l.right}</Body>
            </View>
          ))}
        </View>
      ) : null}
    </>
  )
}

/** No coach program yet: one slab, and the other ways in as quiet rows. Building is offered, never pushed. */
function SetupPrompt({ m, onQuick, onContinue }: { m: TodayModel; onQuick: () => void; onContinue?: () => void }) {
  const { palette } = useTheme()
  const router = useRouter()
  return (
    <>
      <View style={{ paddingTop: 28, paddingBottom: 18 }}>
        <Label>{m.hasHistory ? 'No plan' : 'Welcome'}</Label>
        <Body
          size="title"
          color={palette.ink}
          style={{ fontFamily: fontFamily.numBold, fontSize: 60, lineHeight: 54, letterSpacing: -1.5, marginTop: 12 }}
          accessibilityRole="header"
        >
          Your coach plans it
        </Body>
        <Body size="secondary" tone="ink2" style={{ marginTop: 10 }}>
          {'A few taps, and you get a program. Every day after that, today\u2019s workout is ready.'}
        </Body>
      </View>
      <View style={{ marginTop: 8 }}>
        {ASK_COACH_ENABLED ? <WayIn title="Set up with taps" detail="A few taps, no chat" onPress={() => router.push('/coach/setup' as never)} /> : null}
        {onContinue && m.activeSession ? <WayIn title="Unfinished workout" detail={m.activeSession.name && m.activeSession.name !== 'Workout' ? `${m.activeSession.name}. Continue where you left off` : 'Continue where you left off'} onPress={onContinue} /> : null}
        <WayIn title="Quick start" detail="Log whatever you do. Nothing to set up first" onPress={onQuick} />
        <WayIn title="Build a workout yourself" detail="A name, then the exercises" onPress={() => router.push('/plan/new' as never)} />
        <WayIn title="Bring your history" detail="Strong or Hevy CSV, so sets start from last time" onPress={() => router.navigate('/you' as never)} />
      </View>
    </>
  )
}

/** The coach has a program but could not read today from it: say so, offer Retry. The slab offers a guided workout meanwhile. */
function CoachHiccup({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { palette } = useTheme()
  return (
    <View style={{ paddingTop: 28, paddingBottom: 18 }}>
      <Label>Your program is safe</Label>
      <Body size="title" color={palette.ink} style={{ fontFamily: fontFamily.numBold, fontSize: 60, lineHeight: 54, letterSpacing: -1.5, marginTop: 12 }} accessibilityRole="header">
        {"Today didn't load"}
      </Body>
      <Body size="secondary" tone="ink2" style={{ marginTop: 10 }}>{message}</Body>
      <View style={{ flexDirection: 'row', marginTop: 20 }}>
        <Pill height={44} label="Try again" onPress={onRetry} />
      </View>
    </View>
  )
}

export function TodayScreen() {
  const repos = useRepos()
  const coach = useCoach()
  const router = useRouter()
  const [data, setData] = useState<TodayData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sheet, setSheet] = useState<'minutes' | 'without' | 'run' | null>(null)
  const [swapMove, setSwapMove] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ label: string; token: number; id: string } | null>(null)
  const runr = useRunrInstalled()

  const load = useCallback(async () => {
    const d = await loadTodayData(repos, coach)
    setData(d)
    setError(null)
  }, [repos, coach])

  // a run that runr just handed over: the day is done, so redraw
  useEffect(() => onRunImported(() => { load().catch((e) => setError(String(e?.message ?? e))) }), [load])

  useFocusEffect(
    useCallback(() => {
      let live = true
      load().catch((e) => live && setError(String(e?.message ?? e)))
      return () => {
        live = false
      }
    }, [load]),
  )

  const guard = (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    work().catch((e) => setError(String(e?.message ?? e))).finally(() => setBusy(false))
  }
  const go = (make: () => Promise<string>) => guard(async () => router.push(`/session/${await make()}` as never))

  /** One tap: propose, apply, redraw, keep Undo for five seconds. A proposal that went stale is retried once with the fresh one. */
  const change = (req: ChangeRequest, label: string) =>
    guard(async () => {
      const pr = await coach.propose(req)
      if (!pr.ok) { setError(pr.reason); return }
      let id = pr.proposal.id
      let ap = await coach.apply(pr.proposal)
      if (!ap.ok && ap.fresh) { id = ap.fresh.id; ap = await coach.apply(ap.fresh) }
      if (!ap.ok) { setError(ap.reason); return }
      setError(null)
      setUndo({ label, token: Date.now(), id })
      await load()
    })
  const today = (constraints: TodayConstraint[], label: string) => change({ kind: 'today', constraints }, label)

  const doUndo = () => guard(async () => {
    if (undo) await coach.undo(undo.id)
    setUndo(null)
    await load()
  })

  const m = data?.m1 ?? null
  const cv = data?.coach?.view ?? null
  const card = data?.coach?.card ?? null
  const unit = data?.unit ?? 'kg'
  const act = m?.activeSession ?? null
  // a coach program exists but reading it failed: never show the setup slab over it
  const coachFailed = !!data?.coachError
  const manual = !data?.coach && !coachFailed && !!m?.next

  // first run: Goosie asks and the person answers; the taps setup stays one row below
  const setupSlab = () => ASK_COACH_ENABLED
    ? <Slab label="Goosie asks, you answer" inset={false} figure={{ value: 'Set up by talking' }} onPress={() => router.push({ pathname: '/coach/ask', params: { from: 'setup', focus: '1' } })} />
    : <Slab label="A few taps" inset={false} figure={{ value: 'Set up your coach' }} onPress={() => router.push('/coach/setup' as never)} />

  // ---- the one slab
  let slab = null
  if (data && m) {
    const undoProp = undo ? { label: undo.label, token: undo.token, onUndo: doUndo, onExpire: () => setUndo(null) } : undefined
    if (act && !data.coach && !coachFailed && !manual) {
      // no program yet: the one slab is the way into setup; the unfinished workout stays one tap away as a row
      slab = setupSlab()
    } else if (act) {
      slab = <Slab label="Continue" inset={false} figure={{ value: act.name }} undo={undoProp} onPress={() => go(async () => act.id)} />
    } else if (cv && cv.day.kind === 'session' && !cv.done) {
      const plan = cv.day.plan
      slab = <Slab label="Start" inset={false} figure={{ value: startFigure(plan) }} undo={undoProp} onPress={() => go(() => coach.startSession(plan))} />
    } else if (cv && cv.day.kind === 'run' && !cv.done) {
      slab = runr
        ? <Slab label="Opens Runr" inset={false} figure={{ value: 'Start in Runr' }} undo={undoProp} onPress={() => guard(async () => { if (!(await startInRunr({ coach, link: runrLink }, coachNow(repos)))) setError('Runr did not open. Try again, or log the run with I ran it.') })} />
        : <Slab label="Ran it?" inset={false} figure={{ value: 'I ran it' }} undo={undoProp} onPress={() => setSheet('run')} />
    } else if (coachFailed) {
      slab = <Slab label="Coach hiccup" inset={false} figure={{ value: 'Give me a workout' }} onPress={() => go(async () => { const g = await coach.generate(); return coach.startSession(g.plan) })} />
    } else if (!data.coach) {
      slab = manual
        ? <Slab label="Start" inset={false} figure={{ value: m.next!.kind === 'workout' ? m.next!.title : 'Quick start' }} hint={m.next!.kind === 'run' ? 'Runs are done in Runr and report back here.' : undefined} onPress={() => go(async () => startNext(repos, m.next!.kind === 'workout' ? m.next : null))} />
        : setupSlab()
    } else if (undoProp) {
      slab = <Slab label="Changed" inset={false} variant="ghost" figure={{ value: 'Keep going' }} undo={undoProp} haptic={false} />
    }
  }

  const sessionView = cv && cv.day.kind === 'session' ? (cv as TodayView & { day: { kind: 'session' } }) : null
  const planNames = sessionView ? planEquipment(sessionView.day.plan) : []

  return (
    <Screen mode="theme" scroll footer={slab}>
      <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Mark size={16} />
        {m ? <Label tone="ink">{formatDate(m.now)}</Label> : null}
      </View>
      {error ? <Body size="secondary" tone="warn" style={{ marginTop: 12 }}>{error}</Body> : null}

      {card && !act ? (
        <WeekCard
          turn={card}
          onGotIt={() => guard(async () => { await dismissWeekCard(repos, card, coach); await load() })}
          onReview={() => guard(async () => { await dismissWeekCard(repos, card, coach); router.push({ pathname: '/coach/review', params: { block: String(Math.floor(card.week / 4)) } } as never) })}
        />
      ) : null}

      {data && m ? (
        <>
          {/* an unfinished workout keeps the Continue slab, but the day itself still shows (a rest day was a blank screen) */}
          {cv && cv.done ? (
            <DoneDay view={cv} name={doneName(cv)} onRecap={() => cv.sessionId && router.push(`/finish/${cv.sessionId}` as never)} />
          ) : cv && sessionView && !cv.done ? (
            <SessionDay
              view={sessionView}
              unit={unit}
              onProgram={() => router.push('/coach/program' as never)}
              onSwap={setSwapMove}
              readiness={<Readiness view={sessionView} onPick={(n) => guard(async () => { await coach.checkInBefore({ readiness: n }); await load() })} />}
              alternatives={
                <Alternatives
                  view={sessionView}
                  onMinutes={() => setSheet('minutes')}
                  onWithout={() => setSheet('without')}
                  onBeatUp={() => today([{ kind: 'readiness', readiness: 2 }], 'Lighter today')}
                />
              }
            />
          ) : cv && cv.day.kind === 'run' ? (
            <RunDay view={cv as TodayView & { day: { kind: 'run' } }} onProgram={() => router.push('/coach/program' as never)} onStrength={() => change({ kind: 'today', constraints: [] }, 'Strength today')} onMinutes={() => setSheet('minutes')} onRan={runr ? () => setSheet('run') : undefined} />
          ) : cv && cv.day.kind === 'rest' ? (
            <RestDay view={cv} onProgram={() => router.push('/coach/program' as never)} onTrain={act ? undefined : () => change({ kind: 'today', constraints: [] }, 'Guided workout')} />
          ) : manual ? (
            <ManualBody m={m} />
          ) : coachFailed ? (
            <CoachHiccup message={data.coachError!} onRetry={() => guard(load)} />
          ) : !data.coach ? (
            <SetupPrompt m={m} onQuick={() => go(() => quickStart(repos))} onContinue={act ? () => go(async () => act.id) : undefined} />
          ) : null}

          {manual ? (
            <View style={{ marginTop: 16 }}>
              <WayIn title="Set up your coach" detail="The coach builds and adjusts your plan for you" onPress={() => router.push('/coach/setup' as never)} />
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 24, marginBottom: 8 }}>
            {m.last && !m.activeSession && !data.coach ? (
              <Pill height={44} label="Repeat last" accessibilityLabel={`Repeat last session, ${m.last.name}`} onPress={() => go(() => repeatLast(repos, m.last!))} />
            ) : null}
            {/* Offered, not pushed: only beside a manual plan. With a coach program the coach decides the day (Something else covers the rest). */}
            {!m.activeSession && m.next && !data.coach ? <Pill height={44} label="Quick start" onPress={() => go(() => quickStart(repos))} /> : null}
          </View>
          {m.last && !m.activeSession && !data.coach ? <Body size="secondary" tone="ink3">Last: {m.last.name}</Body> : null}
        </>
      ) : null}
      <View style={{ height: gutter }} />

      {sessionView ? (
        <>
          <MinutesSheet visible={sheet === 'minutes'} onClose={() => setSheet(null)} current={sessionView.day.plan.estMin} onPick={(min) => today([{ kind: 'minutes', minutes: min }], `${min} minutes`)} />
          <WithoutSheet visible={sheet === 'without'} onClose={() => setSheet(null)} options={planNames} onPick={(es) => today([{ kind: 'without', equipment: es }], withoutLabel(es))} />
        </>
      ) : null}
      {cv && cv.day.kind === 'run' ? (
        <MinutesSheet visible={sheet === 'minutes'} onClose={() => setSheet(null)} current={Math.round(cv.day.run.durationSec / 60)} choices={RUN_MINUTE_CHOICES} onPick={(min) => today([{ kind: 'minutes', minutes: min }], `${min} minutes`)} />
      ) : null}
      {sessionView ? (
        <TodaySwapSheet
          visible={swapMove !== null}
          onClose={() => setSwapMove(null)}
          moveId={swapMove}
          name={swapMove ? (POOL_BY_ID.get(swapMove)?.name ?? 'exercise') : ''}
          exclude={sessionView.day.plan.items.map((i) => i.moveId)}
          onPick={(o, scope) => change({ kind: 'swap', moveId: swapMove!, toMoveId: o.moveId, scope, exclude: sessionView.day.plan.items.map((i) => i.moveId) }, `Swapped for ${o.name.toLowerCase()}`)}
        />
      ) : null}
      {cv && cv.day.kind === 'run' ? (
        <RunSheet
          visible={sheet === 'run'}
          onClose={() => setSheet(null)}
          plannedMin={Math.round(cv.day.run.durationSec / 60)}
          onSave={(r) => guard(async () => { await coach.reportRun({ ...r, at: coachNow(repos), planned: cv.day.kind === 'run' ? cv.day.run : undefined }); await load() })}
        />
      ) : null}
    </Screen>
  )
}

function doneName(v: TodayView): string {
  if (v.day.kind === 'session') return v.generated || v.day.plan.source === 'generated' ? 'Guided workout' : sessionTitle(v.day.plan)
  if (v.day.kind === 'run') return `${runName(v.day.run)} · ${runMinutes(v.day.run)} min`
  return 'Done'
}
