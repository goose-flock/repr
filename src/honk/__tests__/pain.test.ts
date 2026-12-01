// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { guessArea, hasPainWords } from '../pain'

describe('pain words', () => {
  it.each(['My knee hurts', 'sharp pain in my shoulder', 'a twinge when I press', 'I think I injured my wrist', 'swollen ankle', 'my back aches', 'sprained it', 'it is painful'])(
    '%s', (t) => expect(hasPainWords(t)).toBe(true))

  it.each(['Make today 30 minutes', 'I painted the fence', 'Move Saturday to Sunday', 'a sharper plan please?'])(
    '%s is not pain', (t) => expect(hasPainWords(t)).toBe(false))

  it('guesses the area from the message', () => {
    expect(guessArea('my left knee hurts')).toBe('knee')
    expect(guessArea('shoulders are sore')).toBe('shoulder')
    expect(guessArea('lower back twinge')).toBe('lower_back')
    expect(guessArea('it hurts somewhere')).toBeNull()
  })
})
