// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { ImportResult, Session, SessionExercise, Set, SetKind } from "./types";

/**
 * Repr 1 export. Accepts any of:
 *  - the localStorage dump `{ "workouts": [...] }` (value may be a JSON string, as in a raw localStorage copy)
 *  - sync rows `[{ id, data, updated_at, deleted }]` (data may be an object or a JSON string); deleted rows are skipped
 *  - a bare array of Workout objects
 * Workout shape: see repr/src/lib/types/workout.ts.
 */
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const maybeParse = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
};
const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const s = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

const M = { mi: 1609.344, km: 1000, m: 1 } as const;
const dist = (d: unknown, u: unknown): number | undefined => {
  const v = n(d);
  if (v === undefined || v === 0) return undefined;
  return v * (M[(u as keyof typeof M) ?? "mi"] ?? M.mi);
};

function convertSet(raw: unknown): Set | undefined {
  if (!isObj(raw)) return undefined;
  const set: Set = { kind: "normal" as SetKind };
  const w = n(raw.weight);
  if (w !== undefined && w !== 0) {
    set.weight = w;
    set.weightUnit = raw.weightUnit === "kg" ? "kg" : "lb";
  }
  const reps = n(raw.reps);
  if (reps) set.reps = reps;
  const d = n(raw.durationSeconds);
  if (d) set.durationSeconds = d;
  const dm = dist(raw.distance, raw.distanceUnit);
  if (dm !== undefined) set.distanceM = dm;
  const rpe = n(raw.rpe);
  if (rpe) set.rpe = rpe;
  const note = s(raw.note);
  if (note) set.note = note;
  const c = n(raw.completedAt);
  if (c) set.completedAt = c;
  // Skip planned-but-never-done sets (no value and never completed).
  if (set.weight === undefined && !set.reps && !set.durationSeconds && set.distanceM === undefined && !set.completedAt) {
    return undefined;
  }
  return set;
}

function convertExercise(raw: unknown): SessionExercise | undefined {
  if (!isObj(raw)) return undefined;
  const name = s(raw.exerciseName) ?? s(raw.exerciseId);
  if (!name) return undefined;
  const sets = (Array.isArray(raw.sets) ? raw.sets : []).map(convertSet).filter((x): x is Set => !!x);
  if (sets.length === 0) return undefined;
  return { name, notes: s(raw.notes), supersetGroup: s(raw.supersetGroupId), sets };
}

function blockExercises(b: Json): unknown[] {
  switch (b.flowType) {
    case "lift":
    case "open":
      return Array.isArray(b.exercises) ? b.exercises : [];
    case "circuit":
      return Array.isArray(b.stations) ? b.stations : [];
    case "benchmark":
      return Array.isArray(b.items) ? b.items : [];
    case "pair":
      return Array.isArray(b.pairs) ? b.pairs.flatMap((p) => (isObj(p) && Array.isArray(p.exercises) ? p.exercises : [])) : [];
    default:
      return [];
  }
}

function convertWorkout(w: Json, warnings: string[]): Session | undefined {
  const started = n(w.startedAt);
  if (started === undefined) {
    warnings.push(`Workout ${s(w.id) ?? "?"}: skipped (no startedAt)`);
    return undefined;
  }
  const exercises: SessionExercise[] = [];
  for (const b of Array.isArray(w.blocks) ? w.blocks : []) {
    if (!isObj(b)) continue;
    for (const e of blockExercises(b)) {
      const ex = convertExercise(e);
      if (ex) exercises.push(ex);
    }
    if (b.flowType === "continuous") {
      const dm = dist(b.actualDistance, b.distanceUnit);
      const dur = n(b.actualDurationSeconds);
      if (dm !== undefined || dur) {
        const set: Set = { kind: "normal" };
        if (dm !== undefined) set.distanceM = dm;
        if (dur) set.durationSeconds = dur;
        exercises.push({ name: s(b.name) ?? "Run", sets: [set] });
      }
    }
  }
  const ended = n(w.completedAt);
  return {
    externalId: s(w.id),
    source: "repr-v1",
    name: s(w.name) ?? "Workout",
    startedAt: started,
    endedAt: ended,
    durationSeconds: ended !== undefined && ended >= started ? Math.round((ended - started) / 1000) : undefined,
    notes: s(w.notes),
    exercises,
  };
}

export function parseReprV1(input: string | unknown): ImportResult {
  const warnings: string[] = [];
  let root = typeof input === "string" ? maybeParse(input) : input;
  if (root === undefined) return { sessions: [], warnings: ["Not valid JSON"] };
  if (isObj(root) && "workouts" in root) root = maybeParse(root.workouts) ?? root.workouts;
  if (!Array.isArray(root)) return { sessions: [], warnings: ["No workouts array found"] };
  const sessions: Session[] = [];
  for (const item of root) {
    if (!isObj(item)) continue;
    let w: unknown = item;
    if ("data" in item && ("updated_at" in item || "deleted" in item)) {
      if (item.deleted === true || item.deleted === 1) continue;
      w = maybeParse(item.data);
      if (isObj(w) && !w.id && item.id) w = { ...w, id: item.id };
    }
    if (!isObj(w)) {
      warnings.push(`Row ${s(item.id) ?? "?"}: unreadable data`);
      continue;
    }
    const out = convertWorkout(w, warnings);
    if (out) sessions.push(out);
  }
  return { sessions: sessions.sort((a, b) => a.startedAt - b.startedAt), warnings };
}
