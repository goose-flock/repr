// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import Papa from "papaparse";
import type { Session } from "./import/types";

const pad = (n: number) => String(n).padStart(2, "0");
/** Local "YYYY-MM-DD HH:MM:SS", the format Strong uses. */
export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function fmtDuration(sec: number | undefined): string {
  if (!sec) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
const round = (n: number, p = 3) => Math.round(n * 10 ** p) / 10 ** p;
// Guard against spreadsheet formula injection in free text.
const safe = (s: string | undefined) => (s && /^[=+\-@]/.test(s) ? `'${s}` : (s ?? ""));

export const REPR_EXPORT_FORMAT = "repr-export";
export const REPR_EXPORT_VERSION = 1;

export function exportJson(sessions: Session[], now = Date.now()): string {
  return JSON.stringify(
    { format: REPR_EXPORT_FORMAT, version: REPR_EXPORT_VERSION, exportedAt: now, sessions },
    null,
    2,
  );
}

/** Reads back exportJson output. */
export function parseReprExport(text: string): Session[] {
  const o = JSON.parse(text);
  if (o?.format !== REPR_EXPORT_FORMAT || !Array.isArray(o.sessions)) throw new Error("Not a Repr export");
  return o.sessions as Session[];
}

const REPR_COLUMNS = [
  "session_id", "date", "session", "duration_seconds", "exercise", "set", "kind", "weight", "weight_unit",
  "reps", "seconds", "distance_m", "rpe", "set_note", "exercise_note", "session_note",
] as const;

/** One row per set, Repr's own lossless-enough CSV. */
export function exportCsv(sessions: Session[]): string {
  const rows: (string | number)[][] = [];
  for (const s of sessions) {
    for (const e of s.exercises) {
      e.sets.forEach((st, i) => {
        rows.push([
          s.externalId ?? "", fmtDate(s.startedAt), safe(s.name), s.durationSeconds ?? "", safe(e.name), i + 1,
          st.kind, st.weight ?? "", st.weight !== undefined ? (st.weightUnit ?? "kg") : "", st.reps ?? "",
          st.durationSeconds ?? "", st.distanceM !== undefined ? round(st.distanceM) : "", st.rpe ?? "",
          safe(st.note), safe(e.notes), safe(s.notes),
        ]);
      });
    }
  }
  return Papa.unparse({ fields: [...REPR_COLUMNS], data: rows }, { newline: "\n" });
}

const STRONG_COLUMNS = [
  "Date", "Workout Name", "Duration", "Exercise Name", "Set Order", "Weight", "Weight Unit", "Reps", "RPE",
  "Distance", "Distance Unit", "Seconds", "Notes", "Workout Notes",
];

/** Strong-compatible CSV (importable by Strong, Hevy-style importers and parseStrongCsv). */
export function exportStrongCsv(sessions: Session[]): string {
  const rows: (string | number)[][] = [];
  for (const s of sessions) {
    for (const e of s.exercises) {
      let order = 0;
      for (const st of e.sets) {
        const mark = st.kind === "warmup" ? "W" : st.kind === "drop" ? "D" : st.kind === "failure" ? "F" : String(++order);
        rows.push([
          fmtDate(s.startedAt), safe(s.name), fmtDuration(s.durationSeconds), safe(e.name), mark,
          st.weight ?? 0, st.weight !== undefined ? (st.weightUnit ?? "kg") : "", st.reps ?? 0, st.rpe ?? "",
          st.distanceM !== undefined ? round(st.distanceM / 1000) : 0, st.distanceM !== undefined ? "km" : "",
          st.durationSeconds ?? 0, safe(e.notes), safe(s.notes),
        ]);
      }
    }
  }
  return Papa.unparse({ fields: STRONG_COLUMNS, data: rows }, { newline: "\n" });
}
