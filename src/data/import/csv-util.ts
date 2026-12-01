// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import Papa from "papaparse";
import type { WeightUnit } from "./types";

export interface CsvTable {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCsv(text: string): CsvTable {
  const clean = text.replace(/^﻿/, "");
  const res = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", ";", "\t"],
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  return { headers: res.meta.fields ?? [], rows: res.data };
}

export function num(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const s = v.trim().replace(",", ".");
  if (s === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export function str(v: string | undefined): string | undefined {
  const s = v?.trim();
  return s ? s : undefined;
}

export function unit(v: string | undefined): WeightUnit | undefined {
  const s = v?.trim().toLowerCase();
  if (!s) return undefined;
  if (s.startsWith("lb")) return "lb";
  if (s.startsWith("kg")) return "kg";
  return undefined;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Parses "2023-04-12 18:30:00", "2023-04-12T18:30:00", "12 Apr 2023, 18:30" as local time. */
export function parseLocalDate(v: string | undefined): number | undefined {
  const s = v?.trim();
  if (!s) return undefined;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)).getTime();
  m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})(?:,? (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2].toLowerCase());
    if (mo >= 0) return new Date(+m[3], mo, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)).getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
}

/** "1h 5m", "45m", "1h", "2h 3m 4s", "01:05:00", or plain seconds. */
export function parseDuration(v: string | undefined): number | undefined {
  const s = v?.trim().toLowerCase();
  if (!s) return undefined;
  let m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return m[3] !== undefined ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s)?$/.exec(s);
  if (m && (m[1] || m[2] || m[3])) return +(m[1] ?? 0) * 3600 + +(m[2] ?? 0) * 60 + +(m[3] ?? 0);
  return num(s);
}

export const M_PER_KM = 1000;
export const M_PER_MI = 1609.344;
