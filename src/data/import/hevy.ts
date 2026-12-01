// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { M_PER_KM, M_PER_MI, num, parseCsv, parseLocalDate, str } from "./csv-util";
import type { ImportResult, Session, SessionExercise, Set, SetKind } from "./types";

/**
 * Hevy CSV: title, start_time, end_time, description, exercise_title, superset_id, exercise_notes,
 * set_index, set_type, weight_kg (or weight_lbs), reps, distance_km (or distance_miles),
 * duration_seconds, rpe.
 */
export function parseHevyCsv(text: string): ImportResult {
  const { headers, rows } = parseCsv(text);
  for (const need of ["start_time", "exercise_title"]) {
    if (!headers.includes(need)) return { sessions: [], warnings: [`Not a Hevy CSV: missing column "${need}"`] };
  }
  const warnings: string[] = [];
  const bySession = new Map<string, Session>();
  const exs = new Map<string, SessionExercise>();
  rows.forEach((r, i) => {
    const started = parseLocalDate(r["start_time"]);
    const exName = str(r["exercise_title"]);
    if (started === undefined || !exName) {
      warnings.push(`Line ${i + 2}: skipped (missing start_time or exercise_title)`);
      return;
    }
    const title = str(r["title"]) ?? "Workout";
    const key = `${started}|${title}`;
    let s = bySession.get(key);
    if (!s) {
      const ended = parseLocalDate(r["end_time"]);
      s = {
        source: "hevy",
        name: title,
        startedAt: started,
        endedAt: ended,
        durationSeconds: ended !== undefined && ended >= started ? Math.round((ended - started) / 1000) : undefined,
        notes: str(r["description"]),
        exercises: [],
      };
      bySession.set(key, s);
    }
    // Hevy repeats an exercise as separate blocks only when non-adjacent; group by superset_id too.
    const sup = str(r["superset_id"]);
    const ek = `${key}|${exName}|${sup ?? ""}`;
    let ex = exs.get(ek);
    if (!ex) {
      ex = { name: exName, notes: str(r["exercise_notes"]), supersetGroup: sup, sets: [] };
      s.exercises.push(ex);
      exs.set(ek, ex);
    }
    const t = str(r["set_type"])?.toLowerCase();
    const kind: SetKind = t === "warmup" ? "warmup" : t === "dropset" ? "drop" : t === "failure" ? "failure" : "normal";
    const set: Set = { kind };
    const kg = num(r["weight_kg"]);
    const lb = num(r["weight_lbs"] ?? r["weight_lb"]);
    if (kg !== undefined && kg !== 0) {
      set.weight = kg;
      set.weightUnit = "kg";
    } else if (lb !== undefined && lb !== 0) {
      set.weight = lb;
      set.weightUnit = "lb";
    }
    const reps = num(r["reps"]);
    if (reps !== undefined && reps !== 0) set.reps = reps;
    const km = num(r["distance_km"]);
    const mi = num(r["distance_miles"]);
    if (km !== undefined && km !== 0) set.distanceM = km * M_PER_KM;
    else if (mi !== undefined && mi !== 0) set.distanceM = mi * M_PER_MI;
    const secs = num(r["duration_seconds"]);
    if (secs !== undefined && secs !== 0) set.durationSeconds = secs;
    const rpe = num(r["rpe"]);
    if (rpe !== undefined && rpe !== 0) set.rpe = rpe;
    ex.sets.push(set);
  });
  return { sessions: [...bySession.values()].sort((a, b) => a.startedAt - b.startedAt), warnings };
}
