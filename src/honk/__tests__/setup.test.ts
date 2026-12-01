// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { SETUP_NOTE, SETUP_OPENER, SETUP_OPENER_CHOICES, SETUP_STEPS, countAnswers, hasProgramCard, setupLabel, setupPlaceholder, setupStep } from '../../features/honk/setupProgress'
import { MAX_CHOICES, MAX_CHOICE_CHARS } from '../choices'
import type { ChatItem } from '../types'
import { proposal } from './fakes'

const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'x' })
const program: ChatItem = { kind: 'proposal', id: 'p', status: 'open', proposal: { ...proposal('p_1', { kind: 'deload_week' }), scope: 'program' } }

describe('setup by talking', () => {
  it('progress is the count of answers, at least 1, at most 4 until a program card appears, then 5', () => {
    expect(SETUP_STEPS).toBe(5)
    expect(setupStep(0, false)).toBe(1)
    expect(setupStep(1, false)).toBe(1)
    expect(setupStep(3, false)).toBe(3)
    expect(setupStep(4, false)).toBe(4)
    expect(setupStep(9, false)).toBe(4)
    expect(setupStep(2, true)).toBe(5)
    expect(setupLabel(4)).toBe('SET UP · 4 OF 5')
  })

  it('counts only the person\'s messages, and sees a program card only when it is a program', () => {
    const items: ChatItem[] = [{ kind: 'coach', id: 'c', text: SETUP_OPENER }, user('1'), { kind: 'activity', id: 'a', label: 'X' }, user('2')]
    expect(countAnswers(items)).toBe(2)
    expect(hasProgramCard(items)).toBe(false)
    expect(hasProgramCard([...items, { kind: 'proposal', id: 'q', status: 'open', proposal: proposal('p_2', { kind: 'deload_week' }) }])).toBe(false)
    expect(hasProgramCard([...items, program])).toBe(true)
  })

  it('the composer hint follows the question: lifts last, like "e.g. bench 80 for 5"', () => {
    expect(setupPlaceholder(4, false)).toBe('e.g. bench 80 for 5')
    expect(setupPlaceholder(40, false)).toBe('e.g. bench 80 for 5')
    expect(setupPlaceholder(0, false)).toMatch(/^e\.g\./)
    expect(new Set([0, 1, 2, 3, 4].map((n) => setupPlaceholder(n, false))).size).toBe(5)
    expect(setupPlaceholder(5, true)).toMatch(/^e\.g\./)
  })

  it('Goosie opens with a question and chips that fit the chip rules', () => {
    expect(SETUP_OPENER.endsWith('?')).toBe(true)
    expect(SETUP_OPENER_CHOICES.length).toBeGreaterThan(1)
    expect(SETUP_OPENER_CHOICES.length).toBeLessThanOrEqual(MAX_CHOICES)
    for (const c of SETUP_OPENER_CHOICES) expect(c.length).toBeLessThanOrEqual(MAX_CHOICE_CHARS)
    // the model is told the question was asked: it goes on the person's first message as a note the app wrote
    expect(SETUP_NOTE.startsWith('[') && SETUP_NOTE.endsWith(']')).toBe(true)
    expect(SETUP_NOTE).toContain(SETUP_OPENER)
  })
})
