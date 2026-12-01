// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportCsv, exportJson, exportStrongCsv, parseReprExport } from "../export";
import { importAuto, parseHevyCsv, parseReprV1, parseStrongCsv } from "../import";
import { parseDuration, parseLocalDate } from "../import/csv-util";

const fx = (n: string) => readFileSync(join(__dirname, "../../../fixtures", n), "utf8");
const local = (ms: number) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
};

describe("helpers", () => {
  it("parses durations", () => {
    expect(parseDuration("1h 5m")).toBe(3900);
    expect(parseDuration("45m")).toBe(2700);
    expect(parseDuration("01:05:00")).toBe(3900);
    expect(parseDuration("")).toBeUndefined();
  });
  it("parses dates as local", () => {
    expect(local(parseLocalDate("12 Apr 2023, 18:30")!)).toEqual([2023, 4, 12, 18, 30]);
    expect(local(parseLocalDate("2023-04-12 18:30:00")!)).toEqual([2023, 4, 12, 18, 30]);
  });
});

describe("Strong", () => {
  const r = parseStrongCsv(fx("strong.csv"));
  it("groups sessions and exercises, skips rest rows", () => {
    expect(r.sessions).toHaveLength(2);
    const push = r.sessions[0];
    expect(push.name).toBe("Push Day");
    expect(push.durationSeconds).toBe(3900);
    expect(push.notes).toBe("Felt strong");
    expect(push.exercises.map((e) => e.name)).toEqual(["Bench Press (Barbell)", "Plank", "Pull Up"]);
    const bench = push.exercises[0];
    expect(bench.sets).toHaveLength(3);
    expect(bench.sets[0]).toMatchObject({ kind: "warmup", weight: 40, reps: 10, weightUnit: "kg" });
    expect(bench.sets[2]).toMatchObject({ kind: "normal", weight: 80, reps: 7, rpe: 9 });
    expect(bench.notes).toBe("Pause on chest");
  });
  it("handles bodyweight, timed and distance sets", () => {
    expect(r.sessions[0].exercises[2].sets[0]).toEqual({ kind: "normal", reps: 12 });
    expect(r.sessions[0].exercises[1].sets[0]).toEqual({ kind: "normal", durationSeconds: 60 });
    expect(r.sessions[1].exercises[0].sets[0]).toMatchObject({ distanceM: 5200, durationSeconds: 1500 });
  });
  it("handles semicolons, decimal commas, unit columns, bad rows", () => {
    const n = parseStrongCsv(fx("strong-new.csv"));
    expect(n.sessions).toHaveLength(1);
    const [sq, row] = n.sessions[0].exercises;
    expect(sq.sets[0]).toMatchObject({ weight: 225, weightUnit: "lb", reps: 5, rpe: 7.5 });
    expect(row.sets[0].distanceM).toBeCloseTo(1.5 * 1609.344);
    expect(n.warnings).toHaveLength(1);
  });
  it("rejects other files", () => {
    expect(parseStrongCsv("a,b\n1,2").sessions).toEqual([]);
  });
});

describe("Hevy", () => {
  const r = parseHevyCsv(fx("hevy.csv"));
  it("parses sessions, types, supersets", () => {
    expect(r.sessions).toHaveLength(2);
    const s = r.sessions[0];
    expect(s.durationSeconds).toBe(3900);
    expect(s.notes).toBe("Good session");
    expect(s.exercises).toHaveLength(3);
    expect(s.exercises[0].sets.map((x) => x.kind)).toEqual(["warmup", "normal", "failure"]);
    expect(s.exercises[0].sets[1]).toMatchObject({ weight: 30, weightUnit: "kg", reps: 10, rpe: 8 });
    expect(s.exercises[0].supersetGroup).toBe("1");
    expect(s.exercises[1].supersetGroup).toBe("1");
    expect(s.exercises[2].sets[0]).toEqual({ kind: "normal", durationSeconds: 90 });
  });
  it("converts distance to metres", () => {
    expect(r.sessions[1].exercises[0].sets[0].distanceM).toBeCloseTo(5200);
  });
});

describe("Repr 1", () => {
  it("reads a localStorage dump", () => {
    const r = parseReprV1(fx("repr-v1-localstorage.json"));
    expect(r.sessions).toHaveLength(2);
    const s = r.sessions[0];
    expect(s.externalId).toBe("w-1");
    expect(s.durationSeconds).toBe(3900);
    expect(s.exercises.map((e) => e.name)).toEqual(["Bench Press", "Plank", "Cooldown run", "Push Up"]);
    expect(s.exercises[0].sets).toHaveLength(2); // empty planned set dropped
    expect(s.exercises[0].sets[0]).toMatchObject({ weight: 135, weightUnit: "lb", reps: 8 });
    expect(s.exercises[0].sets[1]).toMatchObject({ weight: 60, weightUnit: "kg", rpe: 9 });
    expect(s.exercises[2].sets[0]).toEqual({ kind: "normal", distanceM: 1000, durationSeconds: 600 });
    expect(r.sessions[1].exercises).toEqual([]);
  });
  it("reads raw localStorage with string values", () => {
    expect(parseReprV1(fx("repr-v1-raw-localstorage.json")).sessions).toHaveLength(2);
  });
  it("reads sync rows and skips deleted", () => {
    const r = parseReprV1(fx("repr-v1-sync-rows.json"));
    expect(r.sessions.map((s) => s.externalId)).toEqual(["w-1", "w-2"]);
  });
  it("reports junk", () => {
    expect(parseReprV1("nope").warnings).not.toHaveLength(0);
    expect(parseReprV1({ workouts: 5 }).sessions).toEqual([]);
  });
});

describe("importAuto", () => {
  it("detects formats", () => {
    expect(importAuto(fx("strong.csv")).sessions[0].source).toBe("strong");
    expect(importAuto(fx("hevy.csv")).sessions[0].source).toBe("hevy");
    expect(importAuto(fx("repr-v1-sync-rows.json")).sessions[0].source).toBe("repr-v1");
    expect(importAuto("x,y\n1,2").warnings).toHaveLength(1);
  });
});

describe("export", () => {
  const sessions = parseHevyCsv(fx("hevy.csv")).sessions;
  it("JSON round-trips", () => {
    expect(parseReprExport(exportJson(sessions, 1))).toEqual(JSON.parse(JSON.stringify(sessions)));
    expect(() => parseReprExport("{}")).toThrow();
  });
  it("Strong CSV round-trips through the Strong importer", () => {
    const back = parseStrongCsv(exportStrongCsv(sessions));
    expect(back.warnings).toEqual([]);
    expect(back.sessions).toHaveLength(2);
    const a = back.sessions[0].exercises[0].sets;
    expect(a.map((x) => x.kind)).toEqual(["warmup", "normal", "failure"]);
    expect(a[1]).toMatchObject({ weight: 30, weightUnit: "kg", reps: 10, rpe: 8 });
    expect(back.sessions[0].durationSeconds).toBe(3900);
    expect(back.sessions[1].exercises[0].sets[0].distanceM).toBeCloseTo(5200);
  });
  it("Repr CSV has a header and one row per set, and neutralises formulas", () => {
    const withFormula = [{ ...sessions[0], name: "=cmd" }];
    const lines = exportCsv(withFormula).split("\n");
    expect(lines[0].startsWith("session_id,date,session")).toBe(true);
    expect(lines).toHaveLength(1 + 5);
    expect(lines[1]).toContain("'=cmd");
  });
});
