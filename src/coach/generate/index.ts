// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Program and session generators. See docs/COACH.md sections 3, 4 and 5.
export { createProgram, generateBlock, carryFromBlock, programId, ENGINE_VERSION } from './program'
export type { BlockInput, BlockCarry, CreateProgramInput } from './program'
export { generateSession } from './session'
export type { GenerateContext } from './session'
export { estimateMinutes, estimateSeconds, fitToBudget } from './time'
export { scheduleWeek } from './schedule'
export { hashSeed, makeRng } from './rng'
