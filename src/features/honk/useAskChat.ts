// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// State of the Goosie chat: the thread, the rows on screen, what is running. The loop itself is src/honk/turn.ts.
import { useCallback, useEffect, useRef, useState } from 'react'
import { POOL_BY_ID, deviceUtcOffset } from '@/coach'
import type { ApplyResult, ChangeProposal, ChangeRequest } from '@/coach/m2'
import type { BodyArea } from '@/coach/types'
import { MEMORY_TEXT_MAX, type GoosieMode } from '@/goosie/contracts'
import { useRepos } from '@/app/_db'
import { useCoach } from '../coach/useCoach'
import { isProgramProposal, startsToday } from '../coach/proposalCard.state'
import { CoachError, COACH_COPY } from '@/honk/errors'
import { appendLog, setUsage } from '@/honk/log'
import { applyTurnEvent, dropAfter, findMemory, memoriesLine, patchMemory, replaceProposal, setProposalStatus } from '@/honk/items'
import { areaLabel } from '@/honk/pain'
import { buildGoosiePrompt, loadPromptInput } from '@/honk/prompt'
import { consentValid, readConsent } from '@/honk/consent'
import { deleteThread, emptyThread, loadThread, saveThread } from '@/honk/thread'
import { noteFor, runTurn, type TurnDeps } from '@/honk/turn'
import { PURGE_AFTER_MS, useMemoryStore } from '@/memory/store'
import type { ChatItem, Thread } from '@/honk/types'
import { CONTEXT_PREFIX, contextNote, type AskParams } from './route'
import { files, newId, transport } from './runtime'
import { SETUP_NOTE, SETUP_OPENER, SETUP_OPENER_CHOICES } from './setupProgress'

/** What went wrong, for the line under the conversation. */
export interface Problem {
  kind: 'offline' | 'plan' | 'allowance' | 'lost' | 'refusal' | 'stuck' | 'server' | 'rejected'
  text: string
  retryable: boolean
}

export type GateNeed = 'signin' | 'consent'

/** What the chat offers after a change was applied: start today's session, or leave setup for Today. */
export interface AfterApply {
  kind: 'today' | 'program'
  proposalId: string
  /** "Upper, 48 min" */
  title?: string
}

export interface AskChat {
  mode: GoosieMode
  ready: boolean
  items: ChatItem[]
  draft: string
  setDraft(t: string): void
  busy: boolean
  /** The one label line while a tool runs. */
  activity: string | null
  problem: Problem | null
  /** Set when a send needs sign-in or consent first; the screen sends the user there and clears it. */
  need: GateNeed | null
  clearNeed(): void
  /** `opts.fromChip`: the text came from a tapped chip, not from typing; it grounds no number and is never an explicit "remember". */
  send(text?: string, opts?: { fromChip?: boolean }): void
  stop(): void
  retry(): void
  newChat(): void
  apply(p: ChangeProposal): Promise<ApplyResult>
  decline(p: ChangeProposal): void
  undo(p: ChangeProposal): Promise<boolean>
  /** A memory row made on this visit has its Undo window open. */
  isFreshMemory(itemId: string): boolean
  /** Keep card: store the sentence (edited or not) as a memory. */
  keepMemory(itemId: string, text?: string): Promise<void>
  /** "Remembered · Undo": take the saved memory back within 5 seconds. */
  undoMemory(itemId: string): Promise<void>
  dismissMemory(itemId: string): void
  after: AfterApply | null
  /** Starts today's planned session and returns its id; null when today is not a session. */
  startToday(): Promise<string | null>
  /** One-tap pain actions: spare the area today, or go easy on it for two weeks. Resolves to one line to show. */
  painAction(kind: 'spare' | 'easy', area: BodyArea): Promise<string>
  /** Offline: a one-tap alternative for today, run locally. Adds a proposal card. */
  localAlternative(req: ChangeRequest): Promise<string | null>
}

function problemOf(e: CoachError): Problem {
  switch (e.kind) {
    case 'offline': return { kind: 'offline', text: COACH_COPY.offline, retryable: true }
    case 'plan': return { kind: 'plan', text: COACH_COPY.plan, retryable: false }
    case 'allowance': return { kind: 'allowance', text: COACH_COPY.allowance, retryable: false }
    case 'stream': return { kind: 'lost', text: COACH_COPY.stream, retryable: true }
    case 'server': return { kind: 'server', text: COACH_COPY.server, retryable: true }
    default: return { kind: 'rejected', text: COACH_COPY.rejected, retryable: false }
  }
}

/** Local YYYY-MM-DD at `now`, for the memory store's end dates. */
function localDay(now: number): string {
  return new Date(now + deviceUtcOffset(now) * 60_000).toISOString().slice(0, 10)
}

export function useAskChat(params: AskParams): AskChat {
  const repos = useRepos()
  const coach = useCoach()
  const memory = useMemoryStore()
  const mode: GoosieMode = params.from === 'setup' ? 'setup' : 'chat'
  const [ready, setReady] = useState(false)
  const [items, setItemsState] = useState<ChatItem[]>([])
  const [draft, setDraft] = useState(params.prompt ?? '')
  const [busy, setBusy] = useState(false)
  const [activity, setActivity] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [need, setNeed] = useState<GateNeed | null>(null)
  const [after, setAfter] = useState<AfterApply | null>(null)
  const freshMemory = useRef(new Set<string>())

  const thread = useRef<Thread>(emptyThread())
  const itemsRef = useRef<ChatItem[]>([])
  const abort = useRef<AbortController | null>(null)
  const last = useRef<{ text: string; userItemId: string; fromChip?: boolean } | null>(null)
  /** Bumped by New chat: a turn that was running when it was tapped must not write into the new thread. */
  const generation = useRef(0)
  const alive = useRef(true)

  const setItems = useCallback((fn: (i: ChatItem[]) => ChatItem[]) => {
    itemsRef.current = fn(itemsRef.current)
    if (alive.current) setItemsState(itemsRef.current)
  }, [])

  const persist = useCallback(async () => {
    try {
      await saveThread(files.thread, { ...thread.current, items: itemsRef.current })
    } catch {
      // the thread is a convenience; a failed write must not break the chat
    }
  }, [])

  const addNote = useCallback((note: string) => {
    thread.current = { ...thread.current, notes: [...thread.current.notes, note] }
  }, [])

  // Load the thread, and leave the model a line about what this question is about.
  useEffect(() => {
    alive.current = true
    let live = true
    loadThread(files.thread).then((t) => {
      if (!live) return
      if (mode === 'setup') {
        // Setup by talking starts a chat of its own, and Goosie asks first (a local line: free, and instant)
        const opener: ChatItem = { kind: 'coach', id: newId(), text: SETUP_OPENER, choices: SETUP_OPENER_CHOICES }
        thread.current = { ...emptyThread(), notes: [SETUP_NOTE], items: [opener] }
        itemsRef.current = [opener]
        setItemsState([opener])
        setReady(true)
        return
      }
      // the entry's context line goes into the system prompt now; notes of older builds are dropped
      thread.current = { ...t, notes: t.notes.filter((n) => !n.startsWith(CONTEXT_PREFIX)) }
      itemsRef.current = t.items
      setItemsState(t.items)
      setReady(true)
    })
    return () => {
      live = false
      alive.current = false
      abort.current?.abort() // leaving the screen aborts the request
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const deps = useCallback((): TurnDeps => ({
    transport,
    coach,
    system: async () => {
      const now = Date.now()
      const ctx = contextNote(params, (id) => POOL_BY_ID.get(id)?.name) ?? undefined
      const built = buildGoosiePrompt(await loadPromptInput(coach, memory, mode, now, deviceUtcOffset(now), ctx))
      // the turn opens with what Goosie read of the person's memories
      if (built.memoriesIncluded > 0) setItems((i) => [...i, { kind: 'activity', id: newId(), label: memoriesLine(built.memoriesIncluded) }])
      return built.system
    },
    assertConsent: async () => {
      if (!consentValid(await readConsent(repos.kv))) throw new CoachError('consent', COACH_COPY.consent)
    },
    log: (body, at) => appendLog(files.log, body, at ?? Date.now()),
    logUsage: (at, u) => setUsage(files.log, at, u),
    newId,
    memory,
    mode,
  }), [coach, repos, memory, mode, setItems]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback(async (text: string, userItemId: string, fromChip?: boolean) => {
    const ac = new AbortController()
    abort.current = ac
    last.current = { text, userItemId, ...(fromChip ? { fromChip: true } : {}) }
    const gen = generation.current
    setBusy(true)
    setProblem(null)
    setActivity(null)
    let units: 'kg' | 'lb' = 'kg'
    try {
      units = (await repos.profile.getSettings()).weightUnit === 'lb' ? 'lb' : 'kg'
    } catch {
      // the unit is a convenience; the tools fall back to kg
    }
    const notesAtStart = thread.current.notes
    const res = await runTurn({ ...deps(), units }, thread.current, text, (ev) => {
      if (gen !== generation.current) return
      if (ev.type === 'tool') setActivity(ev.phase === 'start' ? ev.label : null)
      if (ev.type === 'memory' && ev.out.status === 'saved') freshMemory.current.add(ev.itemId)
      setItems((i) => applyTurnEvent(i, ev))
    }, ac.signal, { fromChip })
    // New chat was tapped while this turn ran: its thread, rows and file belong to the old chat. New chat already reset busy.
    if (gen !== generation.current) return
    setActivity(null)
    // notes added by Apply or Decline while the turn ran are not in the result's thread: keep them for the next message
    const added = thread.current.notes.slice(notesAtStart.length)
    thread.current = added.length ? { ...res.thread, notes: [...res.thread.notes, ...added] } : res.thread
    if (res.status === 'error' && res.error && (res.error.kind === 'signin' || res.error.kind === 'consent')) {
      // Nothing was sent that mattered: take the message back into the composer and ask for what is missing.
      setItems((i) => dropAfter(i, userItemId).filter((x) => x.id !== userItemId))
      if (alive.current) {
        setDraft(text)
        setNeed(res.error.kind === 'signin' ? 'signin' : 'consent')
      }
    } else if (res.status === 'error' && res.error) setProblem(problemOf(res.error))
    else if (res.status === 'refusal') setProblem({ kind: 'refusal', text: COACH_COPY.refusal, retryable: false })
    else if (res.status === 'stuck') setProblem({ kind: 'stuck', text: COACH_COPY.stuck, retryable: false })
    if (abort.current === ac) abort.current = null
    if (alive.current) setBusy(false)
    await persist()
  }, [deps, persist, repos, setItems])

  const send = useCallback((override?: string, opts?: { fromChip?: boolean }) => {
    const text = (override ?? draft).trim()
    if (!text || busy) return
    const fromChip = !!opts?.fromChip && override !== undefined
    const id = newId()
    setItems((i) => [...i, { kind: 'user', id, text, ...(fromChip ? { fromChip: true as const } : {}) }])
    setDraft('')
    void run(text, id, fromChip)
  }, [busy, draft, run, setItems])

  const retry = useCallback(() => {
    const l = last.current
    if (!l || busy) return
    setItems((i) => dropAfter(i, l.userItemId))
    void run(l.text, l.userItemId, l.fromChip)
  }, [busy, run, setItems])

  const stop = useCallback(() => abort.current?.abort(), [])

  const newChat = useCallback(() => {
    generation.current += 1
    abort.current?.abort()
    abort.current = null
    last.current = null
    setBusy(false)
    setActivity(null)
    thread.current = emptyThread()
    itemsRef.current = []
    setItemsState([])
    setProblem(null)
    setAfter(null)
    void deleteThread(files.thread)
  }, [])

  const apply = useCallback(async (p: ChangeProposal): Promise<ApplyResult> => {
    const r = await coach.apply(p)
    if (r.ok) {
      // Marked applied in the saved thread only: the card is showing "Applied · Undo" and decides when to settle.
      itemsRef.current = setProposalStatus(itemsRef.current, p.id, 'applied')
      addNote(noteFor(p.id, 'applied'))
      if (startsToday(p)) setAfter({ kind: 'today', proposalId: p.id, ...(p.title ? { title: p.title } : {}) })
      else if (isProgramProposal(p)) setAfter({ kind: 'program', proposalId: p.id })
      await persist()
    } else if (r.fresh) {
      setItems((i) => replaceProposal(i, p.id, r.fresh!))
    }
    return r
  }, [addNote, coach, persist, setItems])

  const decline = useCallback((p: ChangeProposal) => {
    setItems((i) => setProposalStatus(i, p.id, 'declined'))
    addNote(noteFor(p.id, 'declined'))
    void persist()
  }, [addNote, persist, setItems])

  const undo = useCallback(async (p: ChangeProposal) => {
    const ok = await coach.undo(p.id)
    if (ok) {
      itemsRef.current = setProposalStatus(itemsRef.current, p.id, 'open')
      setAfter((a) => (a?.proposalId === p.id ? null : a))
      addNote(`[Proposal ${p.id} undone]`)
      await persist()
    }
    return ok
  }, [addNote, coach, persist])

  const painAction = useCallback(async (kind: 'spare' | 'easy', area: BodyArea): Promise<string> => {
    const req: ChangeRequest = kind === 'spare'
      ? { kind: 'today', constraints: [{ kind: 'spare', area }] }
      : { kind: 'limit', area, severity: 'careful', weeks: 2 }
    try {
      const r = await coach.propose(req)
      if (!r.ok) return r.reason
      const a = await coach.apply(r.proposal)
      if (!a.ok) return a.reason
    } catch {
      return 'That could not be changed right now.'
    }
    const line = kind === 'spare' ? `Sparing your ${areaLabel(area)} today.` : `Going easy on your ${areaLabel(area)} for 2 weeks.`
    addNote(`[Done on the phone: ${line}]`)
    await persist()
    return line
  }, [addNote, coach, persist])

  const localAlternative = useCallback(async (req: ChangeRequest): Promise<string | null> => {
    try {
      const r = await coach.propose(req)
      if (!r.ok) return r.reason
      setItems((i) => [...i, { kind: 'proposal', id: newId(), proposal: r.proposal, status: 'open' }])
      return null
    } catch {
      return 'That could not be done right now.'
    }
  }, [coach, setItems])

  const isFreshMemory = useCallback((id: string) => freshMemory.current.has(id), [])

  const keepMemory = useCallback(async (itemId: string, text?: string) => {
    const it = findMemory(itemsRef.current, itemId)
    if (!it || it.status !== 'open' || it.out.status !== 'suggested') return
    const sentence = (text ?? it.out.draft.text).trim().slice(0, MEMORY_TEXT_MAX)
    if (!sentence) return
    try {
      const m = await memory.add({ ...it.out.draft, text: sentence }, 'kept', Date.now())
      setItems((i) => patchMemory(i, itemId, { status: 'kept', memoryId: m.id, text: m.text }))
      addNote(`[Memory kept: "${m.text}"]`)
    } catch {
      return // nothing was stored: the card stays open for another tap
    }
    await persist()
  }, [addNote, memory, persist, setItems])

  const undoMemory = useCallback(async (itemId: string) => {
    const it = findMemory(itemsRef.current, itemId)
    if (!it || it.status !== 'saved' || !it.memoryId) return
    try {
      await memory.remove(it.memoryId)
    } catch {
      return
    }
    setItems((i) => patchMemory(i, itemId, { status: 'undone' }))
    addNote('[The person undid that memory]')
    // after the window the soft-deleted row is gone for good
    setTimeout(() => { const t = Date.now(); void memory.purge(t, localDay(t)).catch(() => undefined) }, PURGE_AFTER_MS + 250)
    await persist()
  }, [addNote, memory, persist, setItems])

  const dismissMemory = useCallback((itemId: string) => {
    const it = findMemory(itemsRef.current, itemId)
    if (!it || it.status !== 'open') return
    setItems((i) => patchMemory(i, itemId, { status: 'dismissed' }))
    addNote('[The person did not keep that memory]')
    void persist()
  }, [addNote, persist, setItems])

  const startToday = useCallback(async (): Promise<string | null> => {
    try {
      const v = await coach.today()
      if (v.day.kind !== 'session') return null
      return await coach.startSession(v.day.plan)
    } catch {
      return null
    }
  }, [coach])

  return {
    mode, ready, items, draft, setDraft, busy, activity, problem, need, clearNeed: () => setNeed(null),
    send, stop, retry, newChat, apply, decline, undo, isFreshMemory, keepMemory, undoMemory, dismissMemory, after, startToday,
    painAction, localAlternative,
  }
}
