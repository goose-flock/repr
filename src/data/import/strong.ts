// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { M_PER_KM, M_PER_MI, num, parseCsv, parseDuration, parseLocalDate, str, unit } from "./csv-util";
import type { ImportResult, Session, SessionExercise, Set, SetKind } from "./types";

/**
 * Strong app CSV. Old exports: Date, Workout Name, Duration, Exercise Name, Set Order, Weight, Reps,
 * Distance, Seconds, Notes, Workout Notes, RPE. Newer ones add Weight Unit / Distance Unit.
 * Without a unit column the weight unit is `defaultUnit` (Strong exports in the app's chosen unit).
 */
export function parseStrongCsv(text: string, opts: { defaultUnit?: "kg" | "lb" } = {}): ImportResult {
  const { headers, rows } = parseCsv(text);
  const warnings: string[] = [];
  for (const need of ["date", "exercise name"]) {
    if (!headers.includes(need)) return { sessions: [], warnings: [`Not a Strong CSV: missing column "${need}"`] };
  }
  const defUnit = opts.defaultUnit ?? "kg";
  const bySession = new Map<string, Session>();
  const lastEx = new Map<string, SessionExercise>();
  rows.forEach((r, i) => {
    const line = i + 2;
    const order = str(r["set order"]);
    if (order && /rest/i.test(order)) return; // "Rest Timer" rows
    const started = parseLocalDate(r["date"]);
    const exName = str(r["exercise name"]);
    if (started === undefined || !exName) {
      warnings.push(`Line ${line}: skipped (missing date or exercise)`);
      return;
    }
    const wname = str(r["workout name"]) ?? "Workout";
    const key = `${started}|${wname}`;
    let s = bySession.get(key);
    if (!s) {
      const dur = parseDuration(r["duration"] ?? r["workout duration"]);
      s = {
        source: "strong",
        name: wname,
        startedAt: started,
        durationSeconds: dur,
        endedAt: dur !== undefined ? started + dur * 1000 : undefined,
        notes: str(r["workout notes"]),
        exercises: [],
      };
      bySession.set(key, s);
    }
    const ek = `${key}|${exName}`;
    let ex = lastEx.get(ek);
    if (!ex) {
      ex = { name: exName, sets: [] };
      s.exercises.push(ex);
      lastEx.set(ek, ex);
    }
    const note = str(r["notes"]);
    if (note && !ex.notes) ex.notes = note;
    let kind: SetKind = "normal";
    if (order === "W") kind = "warmup";
    else if (order === "D") kind = "drop";
    else if (order === "F") kind = "failure";
    const set: Set = { kind };
    const w = num(r["weight"]);
    if (w !== undefined && w !== 0) {
      set.weight = w;
      set.weightUnit = unit(r["weight unit"]) ?? defUnit;
    }
    const reps = num(r["reps"]);
    if (reps !== undefined && reps !== 0) set.reps = reps;
    const secs = num(r["seconds"]);
    if (secs !== undefined && secs !== 0) set.durationSeconds = secs;
    const dist = num(r["distance"]);
    if (dist !== undefined && dist !== 0) {
      const du = r["distance unit"]?.trim().toLowerCase();
      set.distanceM = du === "mi" || du === "miles" ? dist * M_PER_MI : du === "m" || du === "meters" ? dist : dist * M_PER_KM;
    }
    const rpe = num(r["rpe"]);
    if (rpe !== undefined && rpe !== 0) set.rpe = rpe;
    ex.sets.push(set);
  });
  return { sessions: [...bySession.values()].sort((a, b) => a.startedAt - b.startedAt), warnings };
}
