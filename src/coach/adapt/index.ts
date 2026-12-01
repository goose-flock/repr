// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Adaptation: what a finished session, a check-in, readiness and the minutes available change.
export { adaptAfterSession, evaluateSession, makeCtx, currentBlock, envOf, type AdaptOpts, type SessionEvaluation, type MoveHold } from './session';
export { adaptWeek, type WeekOpts } from './week';
export { adaptToday, applySessionDeload, fitToTime, type TodayResult, type FitResult } from './today';
export { evaluateMove, reduceMove, nextLoadKg, regressedLoadKg, scoreOf, replaceMove, type MoveCtx, type MoveEvaluation, type PainFlag } from './move';
export { assessFatigue, fatigueEventsFrom, mergeSignals, type FatigueAssessment, type FatigueTrigger } from './fatigue';
export { estimateSessionMinutes, estimateSeconds } from './time';
export { explain, MAX_EXPLANATION_CHARS } from './explain';
export { makeEnv, type AdaptEnv, type MoveInfo } from './env';
