// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "Set up by talking": the pieces of the chat that are phone-side and plain. Pure, so they are tested.
import type { ChatItem } from '@/honk/types'

export const SETUP_STEPS = 5

/**
 * What Goosie asks first. It is local and free, so a setup chat starts with a question instead of an empty page; the
 * model is told it was asked (SETUP_NOTE) and takes the person's first message as the answer.
 */
export const SETUP_OPENER = 'What are you training for?'
export const SETUP_OPENER_CHOICES = ['Get stronger', 'Build muscle', 'Run and lift', 'Stay fit']
export const SETUP_NOTE = `[Setup started. You already asked "${SETUP_OPENER}"; the person's next message answers it. Go on with the next question.]`

/** The person's answers so far: their messages in this chat. */
export function countAnswers(items: ChatItem[]): number {
  return items.reduce((n, i) => n + (i.kind === 'user' ? 1 : 0), 0)
}

/** True once a program proposal is on the screen (a `plan_program` card). */
export function hasProgramCard(items: ChatItem[]): boolean {
  return items.some((i) => i.kind === 'proposal' && i.proposal.scope === 'program')
}

/** n of 5: the count of answers, at least 1 and at most 4 until the program card appears, then 5. */
export function setupStep(answers: number, proposed: boolean): number {
  if (proposed) return SETUP_STEPS
  return Math.min(SETUP_STEPS - 1, Math.max(1, answers))
}

export function setupLabel(step: number): string {
  return `SET UP · ${step} OF ${SETUP_STEPS}`
}

const PLACEHOLDERS = [
  'e.g. get stronger and run a half marathon',
  'e.g. 4 days a week, 50 minutes',
  'e.g. gym, barbell and dumbbells',
  'e.g. left shoulder, no overhead',
  'e.g. bench 80 for 5',
]

/** The composer's hint for the question Goosie has just asked: one per answer given, the last for the lifts. */
export function setupPlaceholder(answers: number, proposed: boolean): string {
  if (proposed) return 'e.g. make it 3 days'
  return PLACEHOLDERS[Math.min(PLACEHOLDERS.length - 1, Math.max(0, answers))]
}

export const CHAT_PLACEHOLDER = 'Tell Goosie…'
