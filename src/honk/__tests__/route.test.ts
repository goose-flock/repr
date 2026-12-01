// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { askParams, contextNote, entryLabel, readAskParams, resolveAskGate, suggestionsFor } from '../../features/honk/route'

describe('ask route', () => {
  it('carries only what was given', () => {
    expect(askParams({ from: 'today' })).toEqual({ from: 'today' })
    expect(askParams({ from: 'session', moveId: 'ring-dip', prompt: '' })).toEqual({ from: 'session', moveId: 'ring-dip' })
  })

  it('the composer bar opens with the keyboard up, setup opens setup', () => {
    expect(askParams({ from: 'today', focus: true })).toEqual({ from: 'today', focus: '1' })
    expect(askParams({ from: 'program', focus: false })).toEqual({ from: 'program' })
    expect(readAskParams({ from: 'today', focus: '1' })).toEqual({ from: 'today', focus: '1' })
    expect(readAskParams({ from: 'today', focus: '0' })).toEqual({ from: 'today' })
    expect(readAskParams({ from: 'setup' })).toEqual({ from: 'setup' })
  })

  it('reads route params, with any unknown origin becoming you', () => {
    expect(readAskParams({ from: 'finish', sessionId: ['s1'] })).toEqual({ from: 'finish', sessionId: 's1' })
    expect(readAskParams({ from: 'elsewhere' })).toEqual({ from: 'you' })
    expect(readAskParams({})).toEqual({ from: 'you' })
  })

  it('walks sign-in, then consent, then the chat', () => {
    expect(resolveAskGate({ status: 'loading', consentGiven: null })).toBe('wait')
    expect(resolveAskGate({ status: 'signed-out', consentGiven: true })).toBe('signin')
    expect(resolveAskGate({ status: 'signed-in', consentGiven: null })).toBe('wait')
    expect(resolveAskGate({ status: 'signed-in', consentGiven: false })).toBe('consent')
    expect(resolveAskGate({ status: 'signed-in', consentGiven: true })).toBe('chat')
  })

  it('names the entry for where it sits', () => {
    expect(entryLabel({ variant: 'pill', from: 'today' })).toBe('Something else')
    expect(entryLabel({ variant: 'pill', from: 'program' })).toBe('Ask about this plan')
    expect(entryLabel({ variant: 'link', from: 'session' })).toBe('Ask about this exercise')
    expect(entryLabel({ variant: 'link', from: 'finish', prompt: 'Why these changes?' })).toBe('Why these changes?')
    expect(entryLabel({ variant: 'row', from: 'you' })).toBe('Tell Goosie…')
    expect(entryLabel({ variant: 'pill', from: 'setup' })).toBe('Set up by talking')
  })

  it('tells the model what the question is about', () => {
    expect(contextNote({ from: 'session', moveId: 'ring-dip' }, () => 'Ring dip')).toBe('[The person is asking about the exercise "Ring dip" (id ring-dip).]')
    expect(contextNote({ from: 'finish', sessionId: 's' }, () => undefined)).toMatch(/workout they just finished/)
    expect(contextNote({ from: 'today' }, () => undefined)).toBeNull()
  })

  it('suggests something for every origin', () => {
    for (const f of ['today', 'session', 'finish', 'program', 'you'] as const) expect(suggestionsFor(f).length).toBeGreaterThan(1)
  })

  it('"I\'m working out today" comes first on Today, and setup has no suggestions (its chips come from Goosie)', () => {
    expect(suggestionsFor('today')[0]).toBe("I'm working out today")
    expect(suggestionsFor('you')).not.toContain("I'm working out today")
    expect(suggestionsFor('setup')).toEqual([])
  })
})
