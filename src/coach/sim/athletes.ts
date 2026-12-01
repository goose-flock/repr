// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The eight simulated athletes of docs/COACH.md section 7.
// Benchmark moveIds are ladder step keys or catalog ids (stable slugs), so any pool that links to them can read them.
import type { Equipment } from '../types';
import { SIM_START } from './api';
import type { AthleteProfile } from './athlete';

const ALL_EQUIPMENT: Equipment[] = [
  'none', 'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell',
  'barbell', 'rack', 'cable', 'machines', 'treadmill', 'bike', 'rower',
]; // 'full_gym' expands to all

const at = SIM_START;

export const ATHLETES: AthleteProfile[] = [
  {
    // 1. Hybrid: jump rope, handstand push-ups, ring pull-ups, ring dips, squats, abs. No hinge, no rows.
    id: 1, name: 'Hybrid (rings and rope)',
    goal: { archetype: 'hybrid' },
    assessment: {
      level: 'intermediate', equipment: ['none', 'pullup_bar', 'rings', 'jump_rope'], daysPerWeek: 4,
      minutesPerSession: 45, limits: [], bodyweightKg: 75,
      benchmarks: [
        { moveId: 'handstand-push-up', reps: 5, at },
        { moveId: 'pull-up', reps: 8, at },
        { moveId: 'ring-dip', reps: 8, at },
        { moveId: 'bodyweight-squat', reps: 30, at },
        { moveId: 'plank', holdSec: 60, at },
      ],
      run: { continuousMin: 20, weeklyMin: 36, easyPaceSecPerKm: 360 },
    },
    trueLevel: 'intermediate', adherence: 0.95, mrvScale: 1, loadE1rm: {},
    ladderPos: {
      'push-to-handstand-push': 9.17, 'pull-to-muscle-up': 4.67, dip: 4.67, 'squat-to-pistol': 4.33,
      'plank-hollow': 3.0, row: 2.5, hinge: 1.5, 'jump-rope': 2.0,
    },
    runCapMin: 20, easyPaceSecPerKm: 360, painAreas: [], bodyweightKg: 75, extraWorkoutProb: 0.05, beforeRate: 0.7,
  },
  {
    // 2. True beginner, no equipment, general fitness.
    id: 2, name: 'True beginner (no equipment)',
    goal: { archetype: 'general' },
    assessment: {
      level: 'beginner', equipment: ['none'], daysPerWeek: 3, minutesPerSession: 30, limits: [], bodyweightKg: 82,
      benchmarks: [
        { moveId: 'push-up', reps: 4, at },
        { moveId: 'bodyweight-squat', reps: 12, at },
        { moveId: 'plank', holdSec: 25, at },
      ],
    },
    trueLevel: 'beginner', adherence: 0.92, mrvScale: 1, loadE1rm: {},
    ladderPos: { 'push-to-handstand-push': 2.0, 'squat-to-pistol': 1.33, 'plank-hollow': 0.67, 'pull-to-muscle-up': 0.8, row: 0.8, hinge: 0.8, dip: 0.5 },
    painAreas: [], bodyweightKg: 82, extraWorkoutProb: 0.05, beforeRate: 0.6,
  },
  {
    // 3. Intermediate barbell lifter, strength, full gym.
    id: 3, name: 'Barbell lifter (strength, full gym)',
    goal: { archetype: 'strength' },
    assessment: {
      level: 'intermediate', equipment: ALL_EQUIPMENT, daysPerWeek: 4, minutesPerSession: 75, limits: [],
      bodyweightKg: 85,
      benchmarks: [
        { moveId: 'back-squat', reps: 5, loadKg: 120, at },
        { moveId: 'bench-press', reps: 5, loadKg: 90, at },
        { moveId: 'deadlift', reps: 5, loadKg: 140, at },
      ],
    },
    trueLevel: 'intermediate', adherence: 0.95, mrvScale: 1,
    loadE1rm: { squat: 140, hinge: 165, h_push: 105, v_push: 65, h_pull: 95, v_pull: 80, lunge: 90 },
    ladderPos: {}, painAreas: [], bodyweightKg: 85, extraWorkoutProb: 0, beforeRate: 0.7,
  },
  {
    // 4. Home hypertrophy, adjustable dumbbells and a bench, chest and back first.
    id: 4, name: 'Home hypertrophy (dumbbells, bench)',
    goal: { archetype: 'hypertrophy', emphasis: ['chest', 'back'] },
    assessment: {
      level: 'intermediate', equipment: ['none', 'dumbbells', 'bench', 'pullup_bar'], daysPerWeek: 5,
      minutesPerSession: 45, limits: [], bodyweightKg: 78,
      benchmarks: [{ moveId: 'db-bench-press', reps: 10, loadKg: 24, at }],
    },
    trueLevel: 'intermediate', adherence: 0.93, mrvScale: 1,
    loadE1rm: { squat: 110, hinge: 130, h_push: 85, v_push: 50, h_pull: 75, v_pull: 70, lunge: 70 },
    ladderPos: { 'pull-to-muscle-up': 2.2 }, painAreas: [], bodyweightKg: 78, extraWorkoutProb: 0.05, beforeRate: 0.7,
  },
  {
    // 5. Endurance-first runner with bands only and two short strength sessions.
    id: 5, name: 'Runner (endurance, bands only)',
    goal: { archetype: 'endurance', run: { distanceKm: 10 } },
    assessment: {
      level: 'intermediate', equipment: ['none', 'bands'], daysPerWeek: 5, minutesPerSession: 30, limits: [],
      bodyweightKg: 68,
      benchmarks: [{ moveId: 'push-up', reps: 15, at }, { moveId: 'bodyweight-squat', reps: 25, at }],
      run: { continuousMin: 40, weeklyMin: 130, easyPaceSecPerKm: 330 },
    },
    trueLevel: 'beginner', adherence: 0.93, mrvScale: 1, loadE1rm: {},
    ladderPos: { 'push-to-handstand-push': 3.83, 'squat-to-pistol': 3.5, 'plank-hollow': 2.0, hinge: 1.5, row: 2.5, 'pull-to-muscle-up': 1.0 },
    runCapMin: 40, easyPaceSecPerKm: 330, painAreas: [], bodyweightKg: 68, extraWorkoutProb: 0, beforeRate: 0.7,
  },
  {
    // 6. Hybrid with a knee the coach must stay away from.
    id: 6, name: 'Hybrid with an avoid-knee limit',
    goal: { archetype: 'hybrid' },
    assessment: {
      level: 'intermediate', equipment: ['none', 'pullup_bar', 'dumbbells', 'bench', 'bands'], daysPerWeek: 4,
      minutesPerSession: 45, limits: [{ area: 'knee', severity: 'avoid', note: 'patellar tendon' }], bodyweightKg: 80,
      benchmarks: [{ moveId: 'pull-up', reps: 6, at }, { moveId: 'push-up', reps: 20, at }],
      run: { continuousMin: 25, weeklyMin: 75, easyPaceSecPerKm: 350 },
    },
    trueLevel: 'intermediate', adherence: 0.93, mrvScale: 1,
    loadE1rm: { hinge: 130, h_push: 80, v_push: 45, h_pull: 70, v_pull: 60 },
    ladderPos: { 'pull-to-muscle-up': 4.33, 'push-to-handstand-push': 4.67, 'plank-hollow': 2.5, hinge: 2.0, row: 3.0 },
    runCapMin: 25, easyPaceSecPerKm: 350, painAreas: ['knee'], bodyweightKg: 80, extraWorkoutProb: 0, beforeRate: 0.7,
  },
  {
    // 7. Inconsistent: 60% adherence, minutes between 20 and 60, one 10-day gap in weeks 5-6.
    id: 7, name: 'Inconsistent (adherence 60%, one gap)',
    goal: { archetype: 'general' },
    assessment: {
      level: 'beginner', equipment: ['none', 'dumbbells', 'bench', 'pullup_bar'], daysPerWeek: 3,
      minutesPerSession: 45, limits: [], bodyweightKg: 88,
      benchmarks: [{ moveId: 'push-up', reps: 8, at }, { moveId: 'bodyweight-squat', reps: 15, at }],
    },
    trueLevel: 'beginner', adherence: 0.6, mrvScale: 1, minutesRange: [20, 60], gap: { fromDay: 33, toDay: 42 },
    loadE1rm: {}, ladderPos: { 'push-to-handstand-push': 2.67, 'squat-to-pistol': 1.83, 'plank-hollow': 1.5 },
    painAreas: [], bodyweightKg: 88, extraWorkoutProb: 0, beforeRate: 0.5,
  },
  {
    // 8. Low recovery: true MRV is 60% of the table cap, so a coach that follows the table overreaches.
    id: 8, name: 'Low recovery (MRV at 60% of the cap)',
    goal: { archetype: 'hypertrophy' },
    assessment: {
      level: 'intermediate', equipment: ['none', 'dumbbells', 'bench', 'barbell', 'rack', 'pullup_bar'],
      daysPerWeek: 4, minutesPerSession: 60, limits: [], bodyweightKg: 80,
      benchmarks: [{ moveId: 'bench-press', reps: 8, loadKg: 70, at }, { moveId: 'back-squat', reps: 8, loadKg: 95, at }],
    },
    trueLevel: 'intermediate', adherence: 0.95, mrvScale: 0.6,
    loadE1rm: { squat: 120, hinge: 140, h_push: 90, v_push: 55, h_pull: 80, v_pull: 70, lunge: 75 },
    ladderPos: { 'pull-to-muscle-up': 2.5 }, painAreas: [], bodyweightKg: 80, extraWorkoutProb: 0, beforeRate: 0.8,
  },
];

export function athleteById(id: number): AthleteProfile {
  const a = ATHLETES.find((x) => x.id === id);
  if (!a) throw new Error(`no athlete ${id}`);
  return a;
}
