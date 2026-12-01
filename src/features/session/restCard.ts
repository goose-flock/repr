// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The live rest card in the notification shade: a chronometer that counts down on its own with
 * "Back squat set 3 · 100 × 5" under it.
 *
 * The real card is native Android (modules/repr-rest-card, installed by nativeRestCard.ts at
 * start-up): an ongoing silent notification with a count-down chronometer that removes itself at 0:00,
 * when the plain "Rest over" notification from restNotifier.ts takes over. Tapping it opens the
 * session; its Log action opens repr://session/<id>?log=1, which logs the current set (SessionScreen handles
 * the link). Only Log is on the card: -15 / +30 / Skip stay in the app. This file keeps the interface and a
 * no-op stub for web and tests.
 * +30 s and -15 s call `show` again with the new `endsAt`; `hide` runs on skip, undo, 0:00, finish.
 */
export interface RestCardState {
  /** When the rest ends, epoch ms. */
  endsAt: number
  /** Seconds the rest started with, for the drain line. */
  total: number
  /** "Back squat set 3". */
  nextLabel: string
  /** "100 × 5". */
  nextResult: string
  /** The session to open when the card is tapped. */
  sessionId?: string
}

export interface RestCard {
  show(state: RestCardState): void
  hide(): void
}

export const stubRestCard: RestCard = {
  show() {},
  hide() {},
}

let current: RestCard = stubRestCard

export function setRestCard(card: RestCard): void {
  current = card
}

export function getRestCard(): RestCard {
  return current
}
