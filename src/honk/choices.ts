// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Reply chips. Goosie ends a reply with one line `Choices: a | b | c` when a quick answer
// fits; the phone strips that line from the words and shows the options as chips. A tapped chip is the person's own
// message. Pure, so it is tested.

export const MAX_CHOICES = 4
export const MAX_CHOICE_CHARS = 24

const LINE = /^\s*choices\s*:\s*(.*)$/i

export interface ParsedChoices {
  /** The reply without its Choices line (and without the blank space it leaves at the end). */
  text: string
  choices: string[]
}

/** Splits the last non-empty line off a reply when it is a Choices line. Anything else about the reply is untouched. */
export function parseChoices(text: string): ParsedChoices {
  const lines = text.split(/\r?\n/)
  let i = lines.length - 1
  while (i >= 0 && lines[i].trim() === '') i--
  const m = i >= 0 ? LINE.exec(lines[i]) : null
  if (!m) return { text, choices: [] }
  const seen = new Set<string>()
  const choices: string[] = []
  for (const raw of m[1].split('|')) {
    const c = raw.trim()
    if (!c || c.length > MAX_CHOICE_CHARS || seen.has(c.toLowerCase())) continue
    seen.add(c.toLowerCase())
    choices.push(c)
    if (choices.length === MAX_CHOICES) break
  }
  return { text: lines.slice(0, i).join('\n').replace(/\s+$/, ''), choices }
}

/**
 * What to show while a reply is still streaming: a finished Choices line is cut, and so is a last line that could still
 * grow into one ("Choi"), so the line never flashes on screen.
 */
export function hideChoicesTail(text: string): string {
  const parsed = parseChoices(text)
  if (parsed.text !== text) return parsed.text
  const nl = text.lastIndexOf('\n')
  const last = text.slice(nl + 1).trim().toLowerCase().replace(/\s+/g, '')
  if (nl !== -1 && last !== '' && 'choices:'.startsWith(last)) return text.slice(0, nl).replace(/\s+$/, '')
  return text
}

const NUM = /\d+(?:[.,]\d+)?/g
/** A number that only counts time or days ("45 min", "4-day"): not a prescription, so a chip may carry it untyped. */
const TIME_NUMBER = /^\s*-?\s*(?:mins?|minutes?|hours?|hrs?|h|days?|weeks?|wks?)\b/i

/**
 * A tapped chip becomes the person's message, so a chip is a way to launder a number: "140 for 5" tapped would ground 140. Any
 * chip that holds a number the person never typed is dropped. The one exception is a time or day count ("Gym, 45 min",
 * "4 days"), which prescribes no load, set or rep. `typed` is the person's own messages, never tool results or the prompt.
 */
export function maskChoices(choices: string[], typed: string[]): string[] {
  const ok = new Set(typed.flatMap((t) => (t.match(NUM) ?? []).map((n) => Number(n.replace(',', '.')))))
  return choices.filter((c) => {
    for (const m of c.matchAll(NUM)) {
      if (TIME_NUMBER.test(c.slice((m.index ?? 0) + m[0].length))) continue
      if (!ok.has(Number(m[0].replace(',', '.')))) return false
    }
    return true
  })
}
