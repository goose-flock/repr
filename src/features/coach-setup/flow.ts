// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The setup pager as a small state machine: five questions and a summary, Back always works, and a line
// tapped on the summary returns to the summary instead of walking the rest of the steps again. Pure.
export type StepId = 'goal' | 'equipment' | 'time' | 'limits' | 'level' | 'summary'

export const STEPS: readonly StepId[] = ['goal', 'equipment', 'time', 'limits', 'level', 'summary']
/** The five questions, the ones the progress eggs count. */
export const QUESTIONS: readonly StepId[] = ['goal', 'equipment', 'time', 'limits', 'level']

export interface FlowState {
  step: StepId
  /** Set when a summary line was tapped: finishing that step goes straight back to the summary. */
  fromSummary: boolean
}

export type FlowAction = { type: 'next' } | { type: 'back' } | { type: 'jump'; step: StepId }

export const START: FlowState = { step: 'goal', fromSummary: false }

/** The next state, or 'exit' when Back is pressed on the first step. */
export function flowReduce(s: FlowState, a: FlowAction): FlowState | 'exit' {
  const i = STEPS.indexOf(s.step)
  switch (a.type) {
    case 'next':
      if (s.fromSummary) return { step: 'summary', fromSummary: false }
      return { step: STEPS[Math.min(STEPS.length - 1, i + 1)]!, fromSummary: false }
    case 'back':
      if (s.fromSummary) return { step: 'summary', fromSummary: false }
      return i === 0 ? 'exit' : { step: STEPS[i - 1]!, fromSummary: false }
    case 'jump':
      return { step: a.step, fromSummary: a.step !== 'summary' && s.step === 'summary' }
  }
}

export type EggKind = 'planned' | 'now' | 'done'

/** The five progress eggs: steps before this one are done, this one is ringed, the rest hollow. All done on the summary. */
export function progressEggs(step: StepId): EggKind[] {
  const at = step === 'summary' ? QUESTIONS.length : QUESTIONS.indexOf(step)
  return QUESTIONS.map((_, i) => (i < at ? 'done' : i === at ? 'now' : 'planned'))
}

/** "Step 2 of 5", or the summary's own word. */
export function stepLabel(step: StepId): string {
  return step === 'summary' ? 'Ready' : `Step ${QUESTIONS.indexOf(step) + 1} of ${QUESTIONS.length}`
}
