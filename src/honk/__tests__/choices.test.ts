// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { MAX_CHOICES, hideChoicesTail, maskChoices, parseChoices } from '../choices'

describe('parseChoices', () => {
  it('cuts the last line and returns the options', () => {
    expect(parseChoices('How long have you got?\nChoices: Gym, 45 min | Gym, 60 min | Home')).toEqual({
      text: 'How long have you got?',
      choices: ['Gym, 45 min', 'Gym, 60 min', 'Home'],
    })
  })

  it('a reply without the line is untouched', () => {
    const t = 'Rest is fine.\n\nSee you tomorrow.'
    expect(parseChoices(t)).toEqual({ text: t, choices: [] })
    expect(parseChoices('')).toEqual({ text: '', choices: [] })
  })

  it('only the last non-empty line counts, with any case and spacing', () => {
    expect(parseChoices('Pick.\n\nchoices :  a|b  \n\n')).toEqual({ text: 'Pick.', choices: ['a', 'b'] })
    // a Choices line that is not last is words, not chips
    const mid = 'Choices: a | b\nand then more'
    expect(parseChoices(mid)).toEqual({ text: mid, choices: [] })
  })

  it('keeps at most four, none over 24 characters, no duplicates, no empty ones', () => {
    const r = parseChoices(`Q\nChoices: one | two | | Two | ${'x'.repeat(25)} | three | four | five`)
    expect(r.choices).toEqual(['one', 'two', 'three', 'four'])
    expect(r.choices.length).toBeLessThanOrEqual(MAX_CHOICES)
    expect(parseChoices(`Q\nChoices: ${'y'.repeat(24)}`).choices).toEqual(['y'.repeat(24)])
  })

  it('a Choices line with nothing usable is still cut', () => {
    expect(parseChoices('Q\nChoices:')).toEqual({ text: 'Q', choices: [] })
  })

  it('a reply that is only a Choices line has no words left', () => {
    expect(parseChoices('Choices: Yes | No')).toEqual({ text: '', choices: ['Yes', 'No'] })
  })
})

describe('hideChoicesTail (while the reply streams)', () => {
  it('hides a finished line and a line that is on its way to being one', () => {
    expect(hideChoicesTail('Gym or home?\nChoices: Gym | Home')).toBe('Gym or home?')
    expect(hideChoicesTail('Gym or home?\nChoi')).toBe('Gym or home?')
    expect(hideChoicesTail('Gym or home?\nChoices:')).toBe('Gym or home?')
    expect(hideChoicesTail('Gym or home?\n\nCh')).toBe('Gym or home?')
  })

  it('leaves ordinary text alone', () => {
    expect(hideChoicesTail('Gym or home?')).toBe('Gym or home?')
    expect(hideChoicesTail('Gym or home?\nChoose one.')).toBe('Gym or home?\nChoose one.')
    expect(hideChoicesTail('C')).toBe('C')
    expect(hideChoicesTail('')).toBe('')
  })
})

describe('maskChoices', () => {
  it('chips with minutes, days or places pass whatever the numbers are', () => {
    expect(maskChoices(['Gym, 45 min', 'Home', '4 days', '3-day split', '1 hour'], ['nothing'])).toEqual(['Gym, 45 min', 'Home', '4 days', '3-day split', '1 hour'])
  })

  it('a kg or lb chip needs its number to be one the person typed', () => {
    expect(maskChoices(['Squat 140 kg', 'Squat 100 kg', 'Home'], ['5 x 5 at 100'])).toEqual(['Squat 100 kg', 'Home'])
    expect(maskChoices(['225 lb'], ['I lift 225 now'])).toEqual(['225 lb'])
  })

  it('a chip is the person\'s next message, so any other number nobody typed is dropped', () => {
    expect(maskChoices(['140 for 5', '3 x 8', 'Yes, 12 reps', '5 x 5'], ['I do 5 x 5'])).toEqual(['5 x 5'])
    expect(maskChoices(['Yes', 'No'], [])).toEqual(['Yes', 'No'])
  })
})
