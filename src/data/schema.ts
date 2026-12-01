// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Versioned SQLite migrations for Repr v2.
 *
 * Rules:
 *  - Never edit a shipped migration; append a new one.
 *  - Every table carries id (TEXT pk), updated_at (epoch ms) and deleted (0/1)
 *    so repr-api's blob sync can push/pull any row and soft-delete it.
 *  - Real units everywhere: kg, metres, seconds. Display units are a setting.
 */

import { SYNC_COLUMNS, type Migration } from '@goose/data-core'

export type { Migration }

const SYNC = SYNC_COLUMNS

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    sql: `
-- ── Exercises ────────────────────────────────────────────────────────────────
CREATE TABLE exercise_ladder (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ${SYNC}
);

CREATE TABLE exercise (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'custom',          -- built-in | imported | custom
  category TEXT NOT NULL DEFAULT 'strength',      -- strength | cardio | flexibility | sports | other
  measurement_type TEXT NOT NULL DEFAULT 'weight_and_reps',
  equipment_type TEXT NOT NULL DEFAULT 'none',
  units TEXT NOT NULL DEFAULT '["kg","reps"]',    -- JSON array of tracked units: kg|reps|bodyweight|time|distance|rounds
  muscle_targets TEXT NOT NULL DEFAULT '[]',      -- JSON array
  secondary_muscle_targets TEXT NOT NULL DEFAULT '[]',
  aliases TEXT NOT NULL DEFAULT '[]',
  instructions TEXT,
  video_url TEXT,
  catalog_version INTEGER,
  ladder_id TEXT REFERENCES exercise_ladder(id),
  ladder_step INTEGER,                            -- 0 = easiest rung
  metadata TEXT NOT NULL DEFAULT '{}',
  ${SYNC}
);
CREATE INDEX exercise_norm ON exercise(normalized_name);
CREATE INDEX exercise_ladder_idx ON exercise(ladder_id, ladder_step);
CREATE INDEX exercise_updated ON exercise(updated_at);

-- ── Workouts (templates) ─────────────────────────────────────────────────────
CREATE TABLE workout (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  notes TEXT,
  est_minutes INTEGER,
  ${SYNC}
);
CREATE INDEX workout_updated ON workout(updated_at);

CREATE TABLE workout_block (
  id TEXT PRIMARY KEY,
  workout_id TEXT NOT NULL REFERENCES workout(id),
  position INTEGER NOT NULL,
  type TEXT NOT NULL,                  -- straight | superset | circuit | interval | continuous | run
  name TEXT,
  purpose TEXT,                        -- warmup | strength | accessory | conditioning | skill | recovery | cooldown
  rounds INTEGER,                      -- circuit/superset rounds
  rest_between_rounds_sec INTEGER,
  time_cap_sec INTEGER,
  target_duration_sec INTEGER,         -- continuous / run
  target_distance_m REAL,              -- continuous / run
  params TEXT NOT NULL DEFAULT '{}',   -- type specific JSON (interval work/rest, run pace target, ...)
  notes TEXT,
  ${SYNC}
);
CREATE INDEX workout_block_workout ON workout_block(workout_id, position);

CREATE TABLE workout_block_exercise (
  id TEXT PRIMARY KEY,
  block_id TEXT NOT NULL REFERENCES workout_block(id),
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  sets INTEGER NOT NULL DEFAULT 1,
  reps_min INTEGER,
  reps_max INTEGER,
  duration_sec INTEGER,
  distance_m REAL,
  load_kg REAL,                        -- target load (added load for bodyweight)
  rest_sec INTEGER,
  rpe_target REAL,
  work_sec INTEGER,                    -- interval: work phase
  rest_after_sec INTEGER,              -- interval: rest phase
  notes TEXT,
  ${SYNC}
);
CREATE INDEX workout_block_exercise_block ON workout_block_exercise(block_id, position);

-- ── Programs ─────────────────────────────────────────────────────────────────
CREATE TABLE program (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  goal TEXT,
  level TEXT,                          -- beginner | intermediate | advanced
  status TEXT NOT NULL DEFAULT 'draft',-- draft | active | archived
  schedule TEXT NOT NULL DEFAULT '[]', -- JSON preferred weekdays, 0 = Monday
  started_at INTEGER,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | coach
  ${SYNC}
);

CREATE TABLE program_week (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL REFERENCES program(id),
  week_number INTEGER NOT NULL,
  notes TEXT,
  ${SYNC}
);
CREATE INDEX program_week_program ON program_week(program_id, week_number);

CREATE TABLE program_day (
  id TEXT PRIMARY KEY,
  week_id TEXT NOT NULL REFERENCES program_week(id),
  day_number INTEGER NOT NULL,         -- 1..7 within the week
  type TEXT NOT NULL,                  -- workout | run | rest | recovery
  workout_id TEXT REFERENCES workout(id),
  run TEXT,                            -- JSON run spec for type=run (done in runr, reported back)
  rationale TEXT,                      -- one sentence of why
  notes TEXT,
  ${SYNC}
);
CREATE INDEX program_day_week ON program_day(week_id, day_number);

-- ── Sessions (instances) ─────────────────────────────────────────────────────
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  workout_id TEXT REFERENCES workout(id),
  program_day_id TEXT REFERENCES program_day(id),
  name TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  duration_sec INTEGER,
  bodyweight_kg REAL,
  feel TEXT,                           -- too_easy | right | too_hard | pain
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'app',  -- app | runr | import
  external_id TEXT,                    -- dedupe key for imports / runr reports
  ${SYNC}
);
CREATE INDEX session_started ON session(started_at);
CREATE UNIQUE INDEX session_external ON session(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE session_exercise (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES session(id),
  block_position INTEGER NOT NULL DEFAULT 0,
  block_type TEXT NOT NULL DEFAULT 'straight',
  group_id TEXT,                       -- exercises sharing it alternate (superset / circuit)
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  exercise_name TEXT NOT NULL,
  measurement_type TEXT NOT NULL,
  feel TEXT,                           -- per-exercise feel
  notes TEXT,
  ${SYNC}
);
CREATE INDEX session_exercise_session ON session_exercise(session_id, position);
CREATE INDEX session_exercise_exercise ON session_exercise(exercise_id);

CREATE TABLE session_set (
  id TEXT PRIMARY KEY,
  session_exercise_id TEXT NOT NULL REFERENCES session_exercise(id),
  position INTEGER NOT NULL,
  round INTEGER,
  kind TEXT NOT NULL DEFAULT 'work',   -- work | warmup
  reps INTEGER,
  weight_kg REAL,                      -- external load
  added_load_kg REAL,                  -- bodyweight movements: load added (negative = assisted)
  duration_sec REAL,
  distance_m REAL,
  rounds REAL,                         -- rounds / laps (can be fractional for AMRAP)
  rpe REAL,
  assumed INTEGER NOT NULL DEFAULT 0,  -- value not explicitly confirmed (time cap expiry)
  completed_at INTEGER,
  rest_sec INTEGER,
  note TEXT,
  ${SYNC}
);
CREATE INDEX session_set_exercise ON session_set(session_exercise_id, position);

CREATE TABLE session_pr (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES session(id),
  session_set_id TEXT,
  exercise_id TEXT NOT NULL,
  type TEXT NOT NULL,                  -- weight | e1rm | volume | reps | duration | distance | pace
  value REAL NOT NULL,
  previous_value REAL,
  achieved_at INTEGER NOT NULL,
  ${SYNC}
);
CREATE INDEX session_pr_exercise ON session_pr(exercise_id, achieved_at);
CREATE INDEX session_pr_session ON session_pr(session_id);

-- ── Check-ins ────────────────────────────────────────────────────────────────
CREATE TABLE check_in (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  scope TEXT NOT NULL,                 -- before | exercise | session
  session_id TEXT REFERENCES session(id),
  session_exercise_id TEXT REFERENCES session_exercise(id),
  feel TEXT,                           -- too_easy | right | too_hard | pain
  pain_area TEXT,
  soreness TEXT NOT NULL DEFAULT '[]', -- JSON muscle targets
  readiness INTEGER,                   -- 1..5
  time_available_min INTEGER,
  notes TEXT,
  ${SYNC}
);
CREATE INDEX check_in_at ON check_in(at);

-- ── Profile, goals, settings ─────────────────────────────────────────────────
CREATE TABLE profile (
  id TEXT PRIMARY KEY,                 -- always 'me'
  name TEXT,
  level TEXT,
  equipment TEXT NOT NULL DEFAULT '[]',
  days_per_week INTEGER,
  session_minutes INTEGER,
  preferred_days TEXT NOT NULL DEFAULT '[]',
  body TEXT NOT NULL DEFAULT '{}',     -- height, weight, age range, injuries ...
  onboarded INTEGER NOT NULL DEFAULT 0,
  ${SYNC}
);

CREATE TABLE goal (
  id TEXT PRIMARY KEY,
  archetype TEXT NOT NULL,             -- e.g. hybrid-athlete, strength, muscle-gain, endurance
  priority INTEGER NOT NULL DEFAULT 1,
  target_date INTEGER,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  ${SYNC}
);

CREATE TABLE setting (
  id TEXT PRIMARY KEY,                 -- the setting key
  value TEXT NOT NULL,                 -- JSON
  ${SYNC}
);
`,
  },
  {
    // The coach's plan travels with the session it was started from, on the session's own row. Before this it lived in
    // one JSON blob on the program row, and last-write-wins sync of that row could drop another device's sessions from
    // the coach's history (docs/README-coach.md, "Storage").
    version: 2,
    name: 'session coach plan',
    sql: `
ALTER TABLE session ADD COLUMN coach_plan TEXT;   -- JSON SessionPlan (src/coach) when the coach handed this session out
CREATE INDEX session_coach ON session(started_at) WHERE coach_plan IS NOT NULL;
`,
  },
  {
    // Goosie's memories: short facts the person asked Goosie to keep. Phone only: the table is not in
    // SYNC_TABLES (health data never leaves the phone), it is not exported, and allowBackup is false.
    version: 3,
    name: 'goosie memory',
    sql: `
CREATE TABLE memory (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,                      -- at most 160 characters, the person's words
  kind TEXT NOT NULL,                      -- body | food | training | life | correction
  source TEXT NOT NULL,                    -- said ("remember X") | kept (Keep card)
  apps TEXT NOT NULL DEFAULT '["repr"]',   -- JSON; which apps may read this memory
  limit_area TEXT,                         -- a body memory linked to Repr's limit on this area
  starts_on TEXT,                          -- YYYY-MM-DD, local
  ends_on TEXT,                            -- YYYY-MM-DD, local; null = no end
  created_at INTEGER NOT NULL,
  ${SYNC}
);
CREATE INDEX memory_created ON memory(created_at);
`,
  },
  {
    // Small markers that belong to this phone only (for example "this phone already sent that session to Nibbl").
    // Unlike `setting`, the table is not in SYNC_TABLES, so a second phone never reads the first phone's markers.
    version: 4,
    name: 'local kv',
    sql: `
CREATE TABLE local_kv (
  id TEXT PRIMARY KEY,                 -- namespaced key, like kv
  value TEXT NOT NULL,                 -- JSON
  ${SYNC}
);
`,
  },
]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version
