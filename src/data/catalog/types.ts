// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Exercise catalog types. Shape mirrors repr-api GET /exercise-library/download.
export type ExerciseCategory = 'strength' | 'cardio' | 'flexibility' | 'other';
export type MeasurementType = 'weight_and_reps' | 'bodyweight_reps' | 'duration_only' | 'distance_duration' | (string & {});
export type EquipmentType = 'none' | 'barbell' | 'dumbbell' | 'cable' | 'machine' | 'kettlebell' | (string & {});
/** "built-in" = server catalog; "builtin" = added locally by scripts/catalog/clean.ts (v10+). */
export type CatalogSource = 'built-in' | 'builtin' | (string & {});

export interface ExerciseMetadata {
  isUnilateral?: boolean;
  logWeightPerSide?: boolean;
  defaultWeightIncrement?: number;
  isBodyweightTracked?: boolean;
  /** v10+: push-horizontal, push-vertical, pull-horizontal, pull-vertical, squat, lunge, hinge, carry, core, conditioning, olympic, isolation, mobility, other. */
  movementPattern?: string;
  /** v10+: set on deprecated entries that were merged into another id. */
  mergedInto?: string;
}

export interface CatalogExercise {
  id: string;
  name: string;
  category: ExerciseCategory | (string & {});
  muscleTargets: string[];
  secondaryMuscleTargets: string[];
  aliases: string[];
  tags: string[];
  measurementType: MeasurementType;
  equipmentType: EquipmentType;
  metadata: ExerciseMetadata;
  equipment?: string;
  /** v11+: our own how-to, 3 to 5 steps. Absent when we have no text for the entry (nothing is shown then). */
  steps?: string[];
  /** v11+: three short form cues. */
  cues?: string[];
  videoUrl?: string;
  status: string;
  source: CatalogSource;
  version: number;
  updatedAt: number;
}

export interface CatalogVersion {
  version: number;
  checksum: string | null;
  updatedAt: number;
}

export interface CatalogPayload extends CatalogVersion {
  exercises: CatalogExercise[];
}

export interface SearchQuery {
  text?: string;
  muscle?: string;
  equipment?: string;
  category?: string;
  limit?: number;
}

export interface SearchHit {
  exercise: CatalogExercise;
  score: number;
}

export interface LadderStep {
  /** Stable slug owned by Repr v2, never changes. */
  key: string;
  name: string;
  /** Catalog exercise id when the server catalog has it; null when only a ladder step. */
  catalogId: string | null;
  /** Hint for the UI: what makes this step the right one. */
  note?: string;
}

export interface Ladder {
  id: string;
  name: string;
  /** Easiest first. */
  steps: LadderStep[];
}
