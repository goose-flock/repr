// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useEffect, useState } from 'react'
import type { CheckIn } from '@/data/repo/checkin'
import type { Feel, Session } from '@/data/repo/session'
import type { Settings } from '@/data/repo/profile'
import type { Units } from './recap'
import { useCoach } from '@/features/coach/useCoach'
import { useRepos } from './useRepos'

export interface FinishState {
  session: Session | null
  units: Units
  missing: boolean
  sessionFeel: Feel | null
  exerciseFeel: Record<string, Feel>
  setSessionFeel: (f: Feel) => void
  setExerciseFeel: (sessionExerciseId: string, f: Feel) => void
  /** The session came from the coach: "Next time" applies. */
  coached: boolean
  /** What changes next time, one sentence each; null until the coach has answered. */
  nextTime: string[] | null
}

const DEFAULT_UNITS: Units = { weightUnit: 'kg', distanceUnit: 'km' }

/** Loads the finished session and its check-ins; every tap is stored through CheckInRepo. */
export function useFinish(sessionId: string): FinishState {
  const repos = useRepos()
  const [session, setSession] = useState<Session | null>(null)
  const [missing, setMissing] = useState(false)
  const [units, setUnits] = useState<Units>(DEFAULT_UNITS)
  const [checks, setChecks] = useState<CheckIn[]>([])
  const coach = useCoach()
  const [nextTime, setNextTime] = useState<string[] | null>(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      const [s, st, ci] = await Promise.all([
        repos.sessions.get(sessionId),
        repos.profile.getSettings() as Promise<Settings>,
        repos.checkIns.list({ sessionId }),
      ])
      if (!live) return
      if (!s) setMissing(true)
      setSession(s)
      setUnits({ weightUnit: st.weightUnit, distanceUnit: st.distanceUnit })
      setChecks(ci)
    })().catch(() => live && setMissing(true))
    return () => {
      live = false
    }
  }, [repos, sessionId])

  const save = useCallback(
    async (scope: 'session' | 'exercise', feel: Feel, sessionExerciseId?: string) => {
      const prev = checks.find((c) => c.scope === scope && c.sessionExerciseId === sessionExerciseId)
      // Same id again = the same check-in changed its mind, not a second row.
      const row = await repos.checkIns.add({ id: prev?.id, scope, sessionId, sessionExerciseId, feel })
      setChecks((cs) => [row, ...cs.filter((c) => c.id !== row.id)])
    },
    [repos, sessionId, checks],
  )

  // A coached session: once any tap is saved, ask the coach what changes next time. The answer is derived from the logs and
  // the check-in rows, so asking again after a changed feel is safe; 300 ms keeps a quick second tap from asking twice.
  const coached = !!session?.coachPlan
  const tapKey = checks.map((c) => `${c.id}:${c.feel ?? ''}:${c.painArea ?? ''}`).sort().join('|')
  useEffect(() => {
    if (!coached || !session?.completedAt) return
    let live = true
    const t = setTimeout(() => {
      coach.adapt(sessionId).then(
        (r) => live && setNextTime(r.sentences),
        () => live && setNextTime([]),
      )
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [coach, coached, session?.completedAt, sessionId, tapKey])

  const sessionFeel = checks.find((c) => c.scope === 'session')?.feel ?? session?.feel ?? null
  const exerciseFeel: Record<string, Feel> = {}
  for (const c of checks) if (c.scope === 'exercise' && c.sessionExerciseId && c.feel) exerciseFeel[c.sessionExerciseId] = c.feel

  return {
    session,
    units,
    missing,
    sessionFeel,
    exerciseFeel,
    setSessionFeel: (f) => void save('session', f),
    setExerciseFeel: (id, f) => void save('exercise', f, id),
    coached,
    nextTime,
  }
}
