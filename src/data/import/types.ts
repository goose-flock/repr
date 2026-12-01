// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Normalised session shape shared by importers and exporters. src/data/import/toRepo.ts adapts it to SQLite rows. */

export type SetKind = "normal" | "warmup" | "drop" | "failure";
export type WeightUnit = "kg" | "lb";

export interface Set {
  kind: SetKind;
  /** Weight in the unit given by weightUnit (added load for bodyweight moves). */
  weight?: number;
  weightUnit?: WeightUnit;
  reps?: number;
  durationSeconds?: number;
  /** Distance in metres. */
  distanceM?: number;
  rpe?: number;
  note?: string;
  /** Epoch ms, when known. */
  completedAt?: number;
}

export interface SessionExercise {
  name: string;
  notes?: string;
  /** Exercises sharing a value form a superset within the session. */
  supersetGroup?: string;
  sets: Set[];
}

export type ImportSource = "strong" | "hevy" | "repr-v1" | "repr-v2";

export interface Session {
  /** Stable id from the source when it has one (Repr 1 id, Hevy has none). */
  externalId?: string;
  source: ImportSource;
  name: string;
  /** Epoch ms. */
  startedAt: number;
  endedAt?: number;
  durationSeconds?: number;
  notes?: string;
  exercises: SessionExercise[];
}

export interface ImportResult {
  sessions: Session[];
  /** Human-readable problems (skipped rows, unknown columns). Never thrown. */
  warnings: string[];
}
