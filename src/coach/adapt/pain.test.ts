// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { adaptAfterSession, evaluateSession } from './index';
import { ENV, expectGoodExplanations, exerciseCheck, perf, planned, program, sessionCheck, state, DAY, T0 } from './testkit';

const opts = { env: ENV };
const dips = planned('ring-dip', { sets: 3, reps: [8, 12] });

describe('pain swaps and flags', () => {
  it('stops the move, swaps it for one that does not load the area, and flags the area', () => {
    const ev = evaluateSession(program(), state(), [perf(dips, [8, 7, 6])], [exerciseCheck('ring-dip', { feel: 'pain', painArea: 'shoulder' })], { ...opts, now: T0 });
    expectGoodExplanations(ev.adaptations);
    expect(ev.adaptations).toHaveLength(1);
    expect(ev.adaptations[0]).toMatchObject({ kind: 'swap', from: 'ring-dip', to: 'push-up', scope: 'next_session' });
    expect(ev.adaptations[0]!.explanation.code).toBe('pain');
    expect(ev.adaptations[0]!.explanation.text).toBe('Ring dip hurt your shoulder, so next time it\'s push-up instead.');
    expect(ev.flags).toEqual([{ moveId: 'ring-dip', area: 'shoulder', at: T0, repeat: false }]);
    expect(ev.exclusions).toEqual([]);
    expect(ev.moves['ring-dip']).toMatchObject({ lastFeel: 'pain', topStreak: 0, painAt: [T0], painAreas: ['shoulder'] });
  });

  it('a ladder move prefers the easier rung when it is safe for the area', () => {
    const pu = planned('ring-pull-up');
    const ev = evaluateSession(program(), state(), [perf(pu, [8, 8, 8])], [exerciseCheck('ring-pull-up', { feel: 'pain', painArea: 'shoulder' })], { ...opts, now: T0 });
    expect(ev.adaptations[0]).toMatchObject({ kind: 'swap', from: 'ring-pull-up', to: 'inverted-row' });
  });

  it('drops the move when nothing else fits', () => {
    const lone = planned('plank', { reps: undefined, holdSec: 40, role: 'accessory' });
    const out = adaptAfterSession(program(), state(), [perf(lone, [{ holdSec: 20 }])], [exerciseCheck('plank', { feel: 'pain', painArea: 'lower_back' })], { ...opts, now: T0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'drop', moveId: 'plank' });
    expectGoodExplanations(out);
  });

  it('respects avoid limits when choosing the replacement', () => {
    const prog = program({ limits: [{ area: 'wrist', severity: 'avoid' }] });
    const out = adaptAfterSession(prog, state(), [perf(dips, [8, 7, 6])], [exerciseCheck('ring-dip', { feel: 'pain', painArea: 'shoulder' })], { ...opts, now: T0 });
    expect(out[0]).toMatchObject({ kind: 'drop', moveId: 'ring-dip' });   // push-up loads the wrist, the other h_push moves the shoulder
  });

  it('a session-level pain tap with an area applies to the moves that load it', () => {
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 80 });
    const ev = evaluateSession(program(), state(), [perf(squat, [{ reps: 5, loadKg: 80 }]), perf(dips, [8, 8, 8])], [sessionCheck({ feel: 'pain', painArea: 'knee' })], { ...opts, now: T0 });
    expect(ev.flags.map((f) => f.moveId)).toEqual(['back-squat']);
    expect(ev.adaptations).toHaveLength(1);
    expect(ev.adaptations[0]).toMatchObject({ kind: 'drop', moveId: 'back-squat' });    // every other squat loads the knee too
  });

  it('a second pain in the same area within 14 days excludes the area for two weeks and swaps every slot that loads it', () => {
    const earlier = T0 - 5 * DAY;
    const st = state({ moves: { 'ring-dip': { painAt: [earlier], painAreas: ['shoulder'] } } });
    const pu = planned('ring-pull-up');
    const ev = evaluateSession(program(), st, [perf(pu, [8, 8, 8])], [exerciseCheck('ring-pull-up', { feel: 'pain', painArea: 'shoulder' })], { ...opts, now: T0 });
    expectGoodExplanations(ev.adaptations);
    expect(ev.flags[0]).toMatchObject({ area: 'shoulder', repeat: true });
    expect(ev.exclusions).toEqual([{ area: 'shoulder', until: T0 + 14 * DAY }]);
    const swapped = ev.adaptations.filter((a) => a.kind === 'swap' || a.kind === 'drop').map((a) => (a.kind === 'swap' ? a.from : a.kind === 'drop' ? a.moveId : ''));
    expect(swapped.sort()).toEqual(['hspu', 'ring-dip', 'ring-pull-up']);
    for (const a of ev.adaptations) {
      expect(a.explanation.code).toBe('pain_repeat');
      expect(a.explanation.text).toContain('see a professional if it persists');
    }
    expect(ev.adaptations.find((a) => a.kind === 'swap' && a.from === 'ring-dip')!.scope).toBe('next_week');
  });

  it('pain older than 14 days does not repeat', () => {
    const st = state({ moves: { 'ring-dip': { painAt: [T0 - 20 * DAY], painAreas: ['shoulder'] } } });
    const ev = evaluateSession(program(), st, [perf(planned('ring-pull-up'), [8, 8, 8])], [exerciseCheck('ring-pull-up', { feel: 'pain', painArea: 'shoulder' })], { ...opts, now: T0 });
    expect(ev.flags[0]!.repeat).toBe(false);
    expect(ev.exclusions).toEqual([]);
  });

  it('never progresses a move with a recent pain flag', () => {
    const st = state({ moves: { 'ring-pull-up': { topStreak: 1, painAt: [T0 - 3 * DAY], painAreas: ['elbow'] } } });
    const ev = evaluateSession(program(), st, [perf(planned('ring-pull-up'), [12, 12, 12])], [exerciseCheck('ring-pull-up', { feel: 'right' })], { ...opts, now: T0 });
    expect(ev.adaptations).toEqual([]);
    const later = evaluateSession(program(), state({ moves: { 'ring-pull-up': { topStreak: 1, painAt: [T0 - 20 * DAY], painAreas: ['elbow'] } } }), [perf(planned('ring-pull-up'), [12, 12, 12])], [exerciseCheck('ring-pull-up', { feel: 'right' })], { ...opts, now: T0 });
    expect(later.adaptations[0]).toMatchObject({ kind: 'ladder' });
  });

  it('careful limits halve the load step', () => {
    const prog = program({ limits: [{ area: 'knee', severity: 'careful' }] });
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 100 });
    const out = adaptAfterSession(prog, state(), [perf(squat, [8, 8, 8].map((reps) => ({ reps, loadKg: 100, rpe: 8 })))], [exerciseCheck('back-squat', { feel: 'right' })], { ...opts, now: T0 });
    expect(out[0]).toMatchObject({ kind: 'load', fromKg: 100, toKg: 101.25 });
  });
});
