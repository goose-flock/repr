// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { Db } from '../db'
import type { RepoOptions } from './base'
import { createCheckInRepo } from './checkin'
import { createExerciseRepo } from './exercise'
import { createKvRepo, createLocalKvRepo } from './kv'
import { createMemoryRepo } from './memory'
import { createProfileRepo } from './profile'
import { createProgramRepo } from './program'
import { createSessionRepo } from './session'
import { createWorkoutRepo } from './workout'

export function createRepos(db: Db, opts?: RepoOptions) {
  return {
    exercises: createExerciseRepo(db, opts),
    workouts: createWorkoutRepo(db, opts),
    sessions: createSessionRepo(db, opts),
    programs: createProgramRepo(db, opts),
    checkIns: createCheckInRepo(db, opts),
    profile: createProfileRepo(db, opts),
    kv: createKvRepo(db, opts),
    localKv: createLocalKvRepo(db, opts),
    memory: createMemoryRepo(db, opts),
  }
}
export type Repos = ReturnType<typeof createRepos>

export * from './base'
export * from './checkin'
export * from './exercise'
export * from './kv'
export * from './memory'
export * from './pr'
export * from './profile'
export * from './program'
export * from './session'
export * from './workout'
