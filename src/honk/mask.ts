// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Ungrounded numbers are masked. After a reply finishes, any number with a training unit
// (kg, lb, reps, sets, "3 x 8", min, s, km) that is not in this turn's tool results or in what the user typed is
// replaced with a dash, and the reply is flagged so the screen can say "not from your plan".
//
// A number is grounded when every figure in it appears as a whole number in the allowed text. That is deliberately
// plain: tool results carry their numbers as JSON fields ("sets":3), not next to a unit, so the unit cannot be matched.

export const MASK = '–'

const NUM = String.raw`\d+(?:[.,]\d+)?`
const UNIT = String.raw`(?:kgs?|lbs?|pounds?|reps?|sets?|minutes?|mins?|seconds?|secs?|km|s)`
// "3 x 8", "8-12 reps", "45 min", "45-minute", "60s", "5 x 20 kg"
// No lookbehind (older Hermes builds lack it): the character before the number is captured and put back.
const TOKEN = new RegExp(
  String.raw`(^|[^\w.,])(${NUM}\s*[x×]\s*${NUM}(?:\s*${UNIT})?|${NUM}(?:\s*[-–]\s*${NUM})?\s*-?\s*${UNIT})(?![\w])`,
  'gi',
)

function figures(text: string): number[] {
  return (text.match(new RegExp(NUM, 'g')) ?? []).map((n) => Number(n.replace(',', '.')))
}

/** The set of numbers that may appear in the reply. */
export function groundedNumbers(sources: string[]): Set<number> {
  const out = new Set<number>()
  for (const s of sources) {
    for (const n of figures(s)) out.add(n)
    // JSON arrays and lists put a comma between whole numbers ("reps":[5,8]); read that as "5" and "8" as well as
    // the decimal comma "5,8" (= 5.8), so a range a tool returned stays grounded.
    for (const n of figures(s.replace(/,/g, ' '))) out.add(n)
  }
  return out
}

export interface Masked {
  text: string
  /** How many numbers were replaced. */
  masked: number
}

export function maskUngrounded(reply: string, sources: string[]): Masked {
  const ok = groundedNumbers(sources)
  let masked = 0
  const text = reply.replace(TOKEN, (_all, pre: string, token: string) => {
    if (figures(token).every((n) => ok.has(n))) return pre + token
    masked++
    return pre + MASK
  })
  return { text, masked }
}
