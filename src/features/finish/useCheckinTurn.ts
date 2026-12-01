// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// One Goosie turn in `checkin` mode from the Finish screen. The person typed a reply ("bad sleep"); the
// turn runs through runTurn with the tools on its own throwaway thread, so it never enters the chat thread. The request is
// logged like any other ("What Goosie saw"). `record_checkin` comes back as a card with one OK.
import { useCallback, useEffect, useRef, useState } from 'react'
import { deviceUtcOffset } from '@/coach'
import type { ApplyResult, ChangeProposal } from '@/coach/m2'
import { useRepos } from '@/app/_db'
import { useAuth } from '@/auth/useAuth'
import { useCoach } from '@/features/coach/useCoach'
import { files, newId, transport } from '@/features/honk/runtime'
import { ASK_COACH_ENABLED, consentValid, readConsent } from '@/honk/consent'
import { CoachError, COACH_COPY } from '@/honk/errors'
import { appendLog, setUsage } from '@/honk/log'
import { buildGoosiePrompt, loadPromptInput } from '@/honk/prompt'
import { emptyThread } from '@/honk/thread'
import { runTurn } from '@/honk/turn'
import { useMemoryStore } from '@/memory/store'
import { checkinContext, type CheckinTarget } from './checkinLine'

export interface CheckinTurn {
  /** Signed in, consent v2 given and Goosie switched on: the "Tell Goosie…" field may show. */
  available: boolean
  busy: boolean
  /** Goosie's reply, if it said anything besides the card. */
  reply: string | null
  /** `record_checkin` (or another change) waiting for the person's OK. */
  card: ChangeProposal | null
  problem: string | null
  send(text: string): void
  apply(p: ChangeProposal): Promise<ApplyResult>
  decline(p: ChangeProposal): void
}

export function useCheckinTurn(sessionId: string, target: CheckinTarget | null, units: 'kg' | 'lb'): CheckinTurn {
  const repos = useRepos()
  const coach = useCoach()
  const memory = useMemoryStore()
  const auth = useAuth()
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState<string | null>(null)
  const [card, setCard] = useState<ChangeProposal | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const alive = useRef(true)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    alive.current = true
    let live = true
    if (ASK_COACH_ENABLED) readConsent(repos.kv).then((r) => live && setConsent(consentValid(r))).catch(() => {})
    return () => {
      live = false
      alive.current = false
      abort.current?.abort()
    }
  }, [repos])

  const send = useCallback((text: string) => {
    const t = text.trim()
    if (!t || busy || !target) return
    const ac = new AbortController()
    abort.current = ac
    setBusy(true)
    setProblem(null)
    setReply(null)
    setCard(null)
    void (async () => {
      const thread = { ...emptyThread(), notes: [checkinContext(sessionId, target, coach.poolMoveId)] }
      let said = ''
      const res = await runTurn(
        {
          transport,
          coach,
          memory,
          mode: 'checkin',
          units,
          system: async () => {
            const now = Date.now()
            return buildGoosiePrompt(await loadPromptInput(coach, memory, 'checkin', now, deviceUtcOffset(now), thread.notes[0])).system
          },
          assertConsent: async () => {
            if (!consentValid(await readConsent(repos.kv))) throw new CoachError('consent', COACH_COPY.consent)
          },
          log: (body, at) => appendLog(files.log, body, at ?? Date.now()),
          logUsage: (at, u) => setUsage(files.log, at, u),
          newId,
        },
        thread,
        t,
        (ev) => {
          if (ev.type === 'final') said = said ? `${said}\n${ev.text}` : ev.text
          else if (ev.type === 'proposal') setCard(ev.proposal)
        },
        ac.signal,
      ).catch(() => null)
      if (abort.current === ac) abort.current = null
      if (!alive.current) return
      if (!res || res.status === 'error') setProblem(res?.error?.message ?? COACH_COPY.stream)
      else if (res.status === 'refusal') setProblem(COACH_COPY.refusal)
      if (said.trim()) setReply(said.trim())
      setBusy(false)
    })()
  }, [busy, target, sessionId, coach, memory, units, repos])

  const apply = useCallback((p: ChangeProposal) => coach.apply(p), [coach])
  const decline = useCallback(() => setCard(null), [])

  return { available: ASK_COACH_ENABLED && consent && auth.status === 'signed-in', busy, reply, card, problem, send, apply, decline }
}
