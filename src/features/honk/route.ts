// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// How the Goosie chat is opened. Pure, so it is tested.
import type { AskCoachEntryProps } from './AskCoachEntry'

export type AskFrom = AskCoachEntryProps['from']
export type AskParams = { from: AskFrom } & Partial<Record<'prompt' | 'moveId' | 'sessionId', string>> & { focus?: '1' }

const FROM: readonly AskFrom[] = ['today', 'session', 'finish', 'program', 'you', 'setup']

export function askParams(p: Pick<AskCoachEntryProps, 'from' | 'prompt' | 'moveId' | 'sessionId' | 'focus'>): AskParams {
  return {
    from: p.from,
    ...(p.focus ? { focus: '1' as const } : {}),
    ...(p.prompt ? { prompt: p.prompt } : {}),
    ...(p.moveId ? { moveId: p.moveId } : {}),
    ...(p.sessionId ? { sessionId: p.sessionId } : {}),
  }
}

/** Route params come back as strings (or string lists); anything unknown becomes `you`. */
export function readAskParams(raw: Record<string, string | string[] | undefined>): AskParams {
  const one = (k: string) => {
    const v = raw[k]
    const s = Array.isArray(v) ? v[0] : v
    return s ? s : undefined
  }
  const from = one('from') as AskFrom | undefined
  return {
    from: from && FROM.includes(from) ? from : 'you',
    ...(one('focus') === '1' ? { focus: '1' as const } : {}),
    ...(one('prompt') ? { prompt: one('prompt') } : {}),
    ...(one('moveId') ? { moveId: one('moveId') } : {}),
    ...(one('sessionId') ? { sessionId: one('sessionId') } : {}),
  }
}

export type AskGate = 'wait' | 'signin' | 'consent' | 'chat'

/** What stands between the user and the chat, in order: sign-in, then consent. */
export function resolveAskGate(s: { status: 'loading' | 'signed-out' | 'signed-in'; consentGiven: boolean | null }): AskGate {
  if (s.status === 'loading') return 'wait'
  if (s.status === 'signed-out') return 'signin'
  if (s.consentGiven === null) return 'wait'
  return s.consentGiven ? 'chat' : 'consent'
}

export function suggestionsFor(from: AskFrom): string[] {
  switch (from) {
    case 'session':
      return ['Why this exercise?', 'Give me an easier version', 'Swap this exercise']
    case 'finish':
      return ['Why these changes?', 'That felt too easy', 'Make next week lighter']
    case 'program':
      return ['Why this plan?', 'Move Saturday to Sunday', 'Make it 3 days a week']
    case 'setup':
      return []
    case 'today':
      return ["I'm working out today", 'Make today 30 minutes', 'No rings today', 'Why this workout?', 'My shoulder is sore']
    default:
      return ['Make today 30 minutes', 'No rings today', 'Why this workout?', 'Move Saturday to Sunday', 'My shoulder is sore']
  }
}

/** The line that tells the model what the question is about. Names an exercise by its pool name, never by user data. */
export function contextNote(p: AskParams, nameOf: (id: string) => string | undefined): string | null {
  if (p.moveId) return `[The person is asking about the exercise "${nameOf(p.moveId) ?? p.moveId}" (id ${p.moveId}).]`
  if (p.sessionId) return '[The person is asking about the workout they just finished.]'
  return null
}

export const CONTEXT_PREFIX = '[The person is asking about'

/** The words on the entry. A prompt doubles as the link text on Finish ("Why these changes?"). */
export function entryLabel(p: Pick<AskCoachEntryProps, 'variant' | 'from' | 'prompt'>): string {
  if (p.variant === 'link' && p.prompt) return p.prompt
  if (p.from === 'setup') return 'Set up by talking'
  if (p.from === 'session') return 'Ask about this exercise'
  if (p.from === 'program') return 'Ask about this plan'
  if (p.variant === 'pill' && p.from === 'today') return 'Something else'
  return 'Tell Goosie…'
}
