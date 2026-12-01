// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Test doubles: a scripted CoachTransport and a fake CoachM2 that records what the tools asked of it.
import { vi } from 'vitest'
import type { ApplyResult, ChangeProposal, ChangeRequest, CoachM2, ProposeResult, SwapOption, TodayView } from '../../coach/m2'
import type { Program } from '../../coach/types'
import { CoachError } from '../errors'
import type { CoachTransport } from '../transport'
import type { StreamEvent, TurnRequest } from '../types'

export function scriptedTransport(calls: (StreamEvent[] | Error)[]): CoachTransport & { requests: TurnRequest[] } {
  const requests: TurnRequest[] = []
  let i = 0
  return {
    requests,
    stream(req) {
      // The loop mutates its messages array after each call, so keep a copy of what was sent.
      requests.push(JSON.parse(JSON.stringify(req)))
      const step = calls[i++]
      if (!step) throw new Error('transport called more often than scripted')
      return (async function* () {
        if (step instanceof Error) throw step
        for (const ev of step) yield ev
      })()
    },
  }
}

export const stop = (s: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'tool_error'): StreamEvent => ({ type: 'stop', stop: s })
export const delta = (text: string): StreamEvent => ({ type: 'delta', text })
export const toolCall = (id: string, name: string, input: unknown): StreamEvent => ({ type: 'toolCall', id, name, input })

export const TODAY: TodayView = {
  day: {
    kind: 'session',
    plan: {
      id: 'sp1', source: 'program', budgetMin: 45, estMin: 42,
      items: [
        { moveId: 'ring-dip', role: 'main', sets: 4, reps: [5, 8], rir: 2, restSec: 120 },
        { moveId: 'bodyweight-squat', role: 'accessory', sets: 3, reps: [12, 15], rir: 2, restSec: 60 },
      ],
    },
  },
  why: 'Week 2 of 4: pushing and legs; ring dips move up a rung today.',
  changes: [],
  constraints: [],
  blockIndex: 0,
  weekIndex: 1,
  weekKind: 'loading',
  done: false,
  doneSentences: [],
}

export function proposal(id: string, request: ChangeRequest, summary = 'Today is cut to 30 minutes.'): ChangeProposal {
  return { id, request, summary, before: ['42 min'], after: ['30 min'], scope: 'today', basedOn: 'rev1' }
}

export interface FakeCoach extends CoachM2 {
  proposed: ChangeRequest[]
  applied: ChangeProposal[]
}

export function fakeCoach(over: Partial<Record<keyof CoachM2, unknown>> = {}): FakeCoach {
  const proposed: ChangeRequest[] = []
  const applied: ChangeProposal[] = []
  let n = 0
  const base = {
    proposed,
    applied,
    today: vi.fn(async () => TODAY),
    program: vi.fn(async () => null as Program | null),
    historySummary: vi.fn(async (o?: { weeks?: number }) => ({
      weeks: o?.weeks ?? 4, sessionsDone: 7, sessionsPlanned: 8, runsDone: 2, moves: [], checkIns: [], changes: ['Ring dips move up to 6-9 reps.'],
    })),
    explain: vi.fn(async () => ['You rated readiness 2, so today is one set lighter.']),
    swapOptions: vi.fn(async (): Promise<SwapOption[]> => [
      { moveId: 'bar-dip', name: 'Bar dip', reason: 'Same pattern without rings.' },
      { moveId: 'bench-dip', name: 'Bench dip', reason: 'A step easier on the shoulders.' },
    ]),
    propose: vi.fn(async (req: ChangeRequest): Promise<ProposeResult> => {
      proposed.push(req)
      return { ok: true, proposal: proposal(`p_${++n}`, req) }
    }),
    apply: vi.fn(async (p: ChangeProposal): Promise<ApplyResult> => {
      applied.push(p)
      return { ok: true, sentences: ['Done.'] }
    }),
    undo: vi.fn(async () => true),
  }
  return { ...base, ...over } as unknown as FakeCoach
}

export const consentError = () => new CoachError('consent', 'no consent')
