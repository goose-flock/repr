// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import {
  blockLabel, canCreateCustom, displayToKg, emptyDraft, estimateMinutes, fieldsFor, filterByMuscle, formatDuration,
  fromWorkout, kgToDisplay, mToDisplay, displayToM, move, newBlock, newExercise, parseDuration, parseNumber,
  programSummary, targetFigure, toWorkoutInput, validateDraft, workoutSummary,
} from '../logic';
import { newRequestId, setPickerResult, subscribePickerResult, takePickerResult } from '../pickerResult';
import { openMemoryDb } from '../../../data/testDb';
import { createRepos } from '../../../data/repo';

describe('parsing', () => {
  it('numbers', () => {
    expect(parseNumber('12')).toBe(12);
    expect(parseNumber('12,5')).toBe(12.5);
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber('-3')).toBeUndefined();
    expect(parseNumber('abc')).toBeUndefined();
  });
  it('durations', () => {
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('1:02:05')).toBe(3725);
    expect(parseDuration('1:75')).toBeUndefined();
    expect(parseDuration('x')).toBeUndefined();
    expect(formatDuration(90)).toBe('1:30');
    expect(formatDuration(undefined)).toBe('');
  });
  it('units round trip', () => {
    expect(kgToDisplay(100, 'lb')).toBe(220.5);
    expect(displayToKg(220.5, 'lb')).toBeCloseTo(100, 1);
    expect(kgToDisplay(60, 'kg')).toBe(60);
    expect(mToDisplay(5000, 'km')).toBe(5);
    expect(displayToM(5, 'km')).toBe(5000);
    expect(displayToM(1, 'mi')).toBe(1609);
  });
});

describe('draft', () => {
  it('defaults by block and measurement', () => {
    const s = newExercise('squat', 'weight_and_reps', 'straight', 120);
    expect(s).toMatchObject({ sets: 3, repsMin: 8, repsMax: 8, restSec: 120 });
    expect(newExercise('plank', 'duration_only', 'straight')).toMatchObject({ durationSec: 60, sets: 3 });
    expect(newExercise('row', 'distance_and_duration', 'continuous')).toMatchObject({ distanceM: 1000, sets: 1 });
    expect(newExercise('burpee', 'bodyweight_reps', 'interval')).toMatchObject({ workSec: 60, restAfterSec: 30 });
    expect(newBlock('interval').rounds).toBe(8);
  });
  it('fields', () => {
    expect(fieldsFor('straight', 'weight_and_reps')).toEqual(['sets', 'reps', 'repsMax', 'load', 'rest']);
    expect(fieldsFor('superset', 'bodyweight_reps')).toEqual(['reps', 'repsMax', 'load', 'rest']);
    expect(fieldsFor('circuit', 'duration_only')).toEqual(['time']);
    expect(fieldsFor('interval', 'duration_only')).toEqual(['work', 'restAfter']);
  });
  it('validates', () => {
    const d = emptyDraft();
    expect(validateDraft(d)).toBe('Name your workout');
    d.name = 'Push';
    expect(validateDraft(d)).toBe('Add an exercise');
    const b = newBlock('straight');
    b.exercises.push({ ...newExercise('bench', 'weight_and_reps', 'straight') });
    d.blocks.push(b);
    expect(validateDraft(d)).toBeNull();
  });
  it('converts to input: drops empty blocks, fixes reps range, keys removed', () => {
    const d = emptyDraft();
    d.name = '  Push  ';
    const b = newBlock('straight');
    const e = newExercise('bench', 'weight_and_reps', 'straight');
    e.repsMin = 10;
    e.repsMax = 6;
    b.exercises.push(e);
    d.blocks.push(b, newBlock('superset'), newBlock('run'));
    const input = toWorkoutInput(d);
    expect(input.name).toBe('Push');
    expect(input.blocks.map((x) => x.type)).toEqual(['straight', 'run']);
    expect(input.blocks[0]!.exercises[0]).toMatchObject({ repsMin: 10, repsMax: 10 });
    expect('key' in input.blocks[0]!).toBe(false);
    expect('key' in input.blocks[0]!.exercises[0]!).toBe(false);
    expect(input.estMinutes).toBeGreaterThan(0);
  });
  it('estimates', () => {
    const b = newBlock('straight');
    b.exercises.push({ ...newExercise('x', 'weight_and_reps', 'straight'), restSec: 60 });
    expect(estimateMinutes({ blocks: [b] })).toBe(Math.round((3 * 100) / 60));
  });
  it('moves', () => {
    expect(move([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});

describe('display', () => {
  it('target figures', () => {
    const e = { exerciseId: 'a', loadKg: 60, repsMin: 8, repsMax: 10, sets: 3 };
    expect(targetFigure(e, 'weight_and_reps', 'straight')).toEqual({ value: '60', unit: 'kg', times: '8–10' });
    expect(targetFigure({ exerciseId: 'a', repsMin: 8 }, 'bodyweight_reps', 'straight')).toEqual({ value: 'BW', unit: undefined, times: '8' });
    expect(targetFigure({ exerciseId: 'a', durationSec: 60 }, 'duration_only', 'straight')).toEqual({ value: '1:00' });
    expect(targetFigure({ exerciseId: 'a', workSec: 60, restAfterSec: 30 }, 'x', 'interval')).toEqual({ value: '1:00', times: '0:30' });
    expect(targetFigure(e, 'weight_and_reps', 'straight', { weight: 'lb', distance: 'mi' }).unit).toBe('lb');
  });
  it('block labels', () => {
    const w = emptyDraft();
    const b = newBlock('straight');
    b.exercises.push(newExercise('a', 'weight_and_reps', 'straight'));
    expect(blockLabel(b, 1)).toBe('01 · STRAIGHT SETS · 3 × 8');
    expect(blockLabel(newBlock('superset'), 2)).toBe('02 · SUPERSET · 3 ROUNDS');
    expect(blockLabel(newBlock('circuit'), 3)).toBe('03 · CIRCUIT · 3 ROUNDS');
    expect(blockLabel(newBlock('run'), 4)).toBe('04 · RUN · 5 KM · IN RUNR');
    expect(blockLabel(newBlock('continuous'), 5)).toBe('05 · CONTINUOUS · 20:00');
    expect(w.blocks).toHaveLength(0);
  });
  it('summaries', () => {
    expect(workoutSummary({ blocks: [{ exercises: [1, 2] }], estMinutes: 45 })).toBe('2 exercises · 45 min');
    expect(programSummary({ weekCount: 1 })).toBe('1 week');
    expect(programSummary({ weekCount: 4, level: 'beginner', goal: 'strength' })).toBe('4 weeks · beginner · strength');
  });
});

describe('picker helpers', () => {
  it('filters and custom', () => {
    const l = [{ name: 'Squat', muscleTargets: ['quads'] }, { name: 'Curl', muscleTargets: ['biceps'] }];
    expect(filterByMuscle(l, 'quads')).toHaveLength(1);
    expect(filterByMuscle(l, null)).toHaveLength(2);
    expect(canCreateCustom('squat', l)).toBe(false);
    expect(canCreateCustom('My lift', l)).toBe(true);
    expect(canCreateCustom('  ', l)).toBe(false);
  });
  it('result store delivers once', () => {
    const id = newRequestId();
    let seen = 0;
    const off = subscribePickerResult(() => { seen++; });
    setPickerResult({ requestId: id, exerciseId: 'x', name: 'X', measurementType: 'weight_and_reps' });
    expect(seen).toBe(1);
    expect(takePickerResult(id)?.exerciseId).toBe('x');
    expect(takePickerResult(id)).toBeUndefined();
    off();
    expect(newRequestId()).not.toBe(id);
  });
});

describe('repo round trip', () => {
  it('saves a draft through WorkoutRepo and loads it back', async () => {
    const db = await openMemoryDb();
    const repos = createRepos(db);
    const ex = await repos.exercises.createCustom({ name: 'Test lift', measurementType: 'weight_and_reps' });
    const d = emptyDraft();
    d.name = 'Pull';
    const b = newBlock('straight');
    b.exercises.push({ ...newExercise(ex.id, ex.measurementType, 'straight'), loadKg: 50 });
    d.blocks.push(b);
    const saved = await repos.workouts.save(toWorkoutInput(d));
    const back = fromWorkout((await repos.workouts.get(saved.id))!);
    expect(back.name).toBe('Pull');
    expect(back.blocks[0]!.exercises[0]).toMatchObject({ exerciseId: ex.id, loadKg: 50, sets: 3 });
    expect(back.blocks[0]!.exercises[0]!.key).toBeTruthy();
    // search seam used by the picker
    expect((await repos.exercises.list({ search: 'test lif' })).map((e) => e.id)).toContain(ex.id);
  });
});
