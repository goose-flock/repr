// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Copy rules. This file is the one place the banned phrases are written out; the scan skips it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COACH_COPY } from '../../honk/errors'
import { buildGoosiePrompt, type PromptInput } from '../../honk/prompt'
import { askParams, entryLabel, suggestionsFor, type AskFrom } from '../../features/honk/route'
import { SETUP_NOTE, SETUP_OPENER, SETUP_OPENER_CHOICES, setupPlaceholder } from '../../features/honk/setupProgress'

const SRC = join(__dirname, '..', '..')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      out.push(...sourceFiles(p))
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

/** Source without comments (the scan is about what the app shows or sends, not about what a comment explains). */
function code(file: string): string {
  return readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

const BANNED = ['allergy-safe', 'allergy safe', 'diagnos', 'rehab', 'treatment', 'physiotherapy exercise']

describe('banned phrases', () => {
  const files = sourceFiles(SRC)

  it('finds the source it should scan', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files.some((f) => f.endsWith(join('honk', 'prompt.ts')))).toBe(true)
  })

  it('none of them appears in the app source, prompt included', () => {
    const hits: string[] = []
    for (const f of files) {
      const text = code(f).toLowerCase()
      for (const b of BANNED) if (text.includes(b)) hits.push(`${relative(SRC, f)}: "${b}"`)
    }
    expect(hits).toEqual([])
  })

  it('nor in the prompt as built', () => {
    const input: PromptInput = { snapshot: { date: '2026-11-21', weekday: 'Saturday' }, memories: [], moves: [], mode: 'chat' }
    const text = (buildGoosiePrompt(input).system + buildGoosiePrompt({ ...input, mode: 'setup' }).system + buildGoosiePrompt({ ...input, mode: 'checkin' }).system).toLowerCase()
    for (const b of BANNED) expect(text).not.toContain(b)
  })
})

describe('Goosie everywhere', () => {
  const OLD = [/ask coach/i, /ask the coach/i, /what honk saw/i]

  it('no string in the app source calls the chat "Ask coach" or the log "What Honk saw"', () => {
    const hits: string[] = []
    for (const f of sourceFiles(SRC)) {
      const text = code(f)
      for (const re of OLD) if (re.test(text)) hits.push(`${relative(SRC, f)}: ${re}`)
    }
    expect(hits).toEqual([])
  })

  it('the chat\'s own copy says Goosie, and never "the coach" as the chat\'s name', () => {
    const lines = [
      ...Object.values(COACH_COPY),
      ...(['today', 'session', 'finish', 'program', 'you', 'setup'] as AskFrom[]).flatMap((from) => [
        ...suggestionsFor(from),
        entryLabel({ variant: 'row', from }),
        entryLabel({ variant: 'pill', from }),
        entryLabel({ variant: 'link', from }),
      ]),
      SETUP_OPENER,
      ...SETUP_OPENER_CHOICES,
      setupPlaceholder(0, false),
    ]
    for (const l of lines) {
      expect(l).not.toMatch(/\bcoach\b/i)
      expect(l).not.toMatch(/\bhonk saw\b/i)
    }
    expect(COACH_COPY.offline).toBe('Goosie needs a connection. Your plan works offline.')
    expect(COACH_COPY.plan).toBe('Goosie is part of Honk. Your plan still adapts on its own.')
    expect(COACH_COPY.allowance).toBe("You've used this month's Goosie allowance. Your plan still adapts on its own.")
    expect(COACH_COPY.server).toBe('Goosie is not available right now.')
    expect(COACH_COPY.refusal).toBe("Goosie can't help with that one.")
    expect(COACH_COPY.stuck).toBe('Goosie got stuck on that one. Try asking another way.')
    expect(COACH_COPY.signin).toBe('Sign in to talk to Goosie.')
    expect(COACH_COPY.consent).toBe('Goosie needs your OK first.')
  })

  it('the entries read as the spec words them', () => {
    expect(entryLabel({ variant: 'row', from: 'you' })).toBe('Tell Goosie…')
    expect(entryLabel({ variant: 'pill', from: 'today' })).toBe('Something else')
    expect(entryLabel({ variant: 'link', from: 'session' })).toBe('Ask about this exercise')
    expect(entryLabel({ variant: 'link', from: 'finish', prompt: 'Why these changes?' })).toBe('Why these changes?')
    expect(askParams({ from: 'setup' })).toEqual({ from: 'setup' })
    // the setup note is for the model; it never says "coach" to the person
    expect(SETUP_NOTE.length).toBeGreaterThan(20)
  })
})
