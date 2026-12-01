// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { parseCsv } from "./csv-util";
import { parseHevyCsv } from "./hevy";
import { parseReprV1 } from "./repr-v1";
import { parseStrongCsv } from "./strong";
import type { ImportResult } from "./types";

export * from "./types";
export { parseHevyCsv, parseReprV1, parseStrongCsv };

/** Picks an importer by content. */
export function importAuto(text: string): ImportResult {
  const t = text.replace(/^﻿/, "").trimStart();
  if (t.startsWith("{") || t.startsWith("[")) return parseReprV1(t);
  const { headers } = parseCsv(text);
  if (headers.includes("start_time") && headers.includes("exercise_title")) return parseHevyCsv(text);
  if (headers.includes("exercise name")) return parseStrongCsv(text);
  return { sessions: [], warnings: ["Unrecognised file format"] };
}
