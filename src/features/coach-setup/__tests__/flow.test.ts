// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { START, STEPS, flowReduce, progressEggs, stepLabel, type FlowAction, type FlowState } from '../flow'

function run(actions: FlowAction[], from: FlowState = START): FlowState {
  let s = from
  for (const a of actions) {
    const r = flowReduce(s, a)
    if (r === 'exit') throw new Error('exited')
    s = r
  }
  return s
}

describe('setup flow', () => {
  it('reaches the summary in five taps with every default accepted, and a sixth builds: six taps in all', () => {
    // goal row (1), Next on equipment (2), time (3), limits (4), Skip on level (5), then "Build my program" (6).
    const taps: FlowAction[] = [{ type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' }]
    expect(taps).toHaveLength(5)
    expect(run(taps).step).toBe('summary')
    expect(taps.length + 1).toBeLessThanOrEqual(8)
  })

  it('walks the steps in order', () => {
    const seen: string[] = [START.step]
    let s = START
    for (let i = 0; i < 5; i++) {
      s = run([{ type: 'next' }], s)
      seen.push(s.step)
    }
    expect(seen).toEqual([...STEPS])
  })

  it('does not go past the summary', () => {
    expect(run([{ type: 'next' }], { step: 'summary', fromSummary: false }).step).toBe('summary')
  })

  it('Back steps back, and leaves on the first step', () => {
    expect(run([{ type: 'next' }, { type: 'next' }, { type: 'back' }]).step).toBe('equipment')
    expect(flowReduce(START, { type: 'back' })).toBe('exit')
  })

  it('a line tapped on the summary comes back to the summary, by Next or by Back', () => {
    const atSummary: FlowState = { step: 'summary', fromSummary: false }
    const jumped = run([{ type: 'jump', step: 'time' }], atSummary)
    expect(jumped).toEqual({ step: 'time', fromSummary: true })
    expect(run([{ type: 'next' }], jumped)).toEqual({ step: 'summary', fromSummary: false })
    expect(run([{ type: 'back' }], jumped)).toEqual({ step: 'summary', fromSummary: false })
  })

  it('jumping while walking forward does not mark the summary as the way back', () => {
    expect(run([{ type: 'jump', step: 'level' }], { step: 'goal', fromSummary: false }).fromSummary).toBe(false)
  })

  it('draws five eggs: done, ringed, hollow', () => {
    expect(progressEggs('goal')).toEqual(['now', 'planned', 'planned', 'planned', 'planned'])
    expect(progressEggs('time')).toEqual(['done', 'done', 'now', 'planned', 'planned'])
    expect(progressEggs('summary')).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(stepLabel('equipment')).toBe('Step 2 of 5')
    expect(stepLabel('summary')).toBe('Ready')
  })
})
