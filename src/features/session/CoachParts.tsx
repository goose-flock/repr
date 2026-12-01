// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Body, Cells, Label, Pill, Segmented, checkInOptions, fontFamily, useTheme, type FeelValue, Sheet } from '@/ui';
import type { SwapOption } from '@/coach/m2';
import type { BodyArea, SessionPlan } from '@/coach/types';
import { areaWord } from '@/coach/ext/describe';
import { useCoach } from '@/features/coach/useCoach';
import type { Slot } from './machine';
import { plannedItemFor, tankLine, warmupLine } from './coachSession';

export const BODY_AREAS: BodyArea[] = ['neck', 'shoulder', 'elbow', 'wrist', 'lower_back', 'hip', 'knee', 'ankle'];

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The plan's cue and reps in reserve under the exercise, and a warm-up line before its first work set. Quiet on purpose. */
export function CoachNote({ plan, slot }: { plan: SessionPlan; slot: Slot }) {
  const item = plannedItemFor(plan, slot.exerciseId);
  const tank = tankLine(item);
  const warm = slot.done || slot.number > 1 ? '' : warmupLine(plan, slot.exerciseId);
  if (!item?.cue && !tank && !warm) return null;
  return (
    <View style={{ paddingBottom: 12, gap: 4 }}>
      {warm ? <Body size="secondary" tone="ink2">{warm}</Body> : null}
      {item?.cue ? <Body size="secondary" tone="ink2">{item.cue}</Body> : null}
      {tank ? <Body size="secondary" tone="ink3">{tank}</Body> : null}
    </View>
  );
}

/** After the last set of an exercise, on the rest screen: too easy, right, too hard, pain. Optional, one tap. */
export function ExerciseCheckIn({ name, value, onFeel, onPain }: { name: string; value?: FeelValue | null; onFeel: (f: FeelValue) => void; onPain: () => void }) {
  return (
    <View style={{ marginTop: 24 }}>
      <Label>{`How was ${name}?`}</Label>
      <View style={{ marginTop: 10 }}>
        <Cells<FeelValue>
          options={checkInOptions}
          value={value}
          onChange={(f) => (f === 'pain' ? onPain() : onFeel(f))}
          accessibilityLabel={`How was ${name}`}
        />
      </View>
    </View>
  );
}

function Row({ title, hint, onPress, tone }: { title: string; hint?: string; onPress: () => void; tone?: 'warn' }) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 56, justifyContent: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.hair2, backgroundColor: pressed ? palette.hair2 : 'transparent' })}
    >
      <Text style={{ fontFamily: fontFamily.wordMedium, fontSize: 17, color: tone === 'warn' ? palette.warn : palette.ink }}>{title}</Text>
      {hint ? <Text style={{ fontFamily: fontFamily.wordRegular, fontSize: 15, color: palette.ink3, marginTop: 2 }}>{hint}</Text> : null}
    </Pressable>
  );
}

function useOptions(moveId: string | undefined, visible: boolean, q: { because?: 'pain' | 'preference'; area?: BodyArea; exclude: string[] }, enabled = true) {
  const coach = useCoach();
  const [options, setOptions] = useState<SwapOption[] | null>(null);
  const key = `${moveId}|${q.because}|${q.area}|${q.exclude.join(',')}`;
  useEffect(() => {
    if (!visible || !moveId || !enabled) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptions(null);
    coach.swapOptions(moveId, { ...(q.because ? { because: q.because } : {}), ...(q.area ? { area: q.area } : {}), exclude: q.exclude }).then(
      (o) => live && setOptions(o),
      () => live && setOptions([]),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coach, key, visible, enabled]);
  return options;
}

/** The exercise menu's "Swap exercise": two to four engine-approved rows, one tap each. */
export function SwapSheet({ visible, onClose, sessionId, moveId, exerciseName, exclude, onDone, onSkip }: {
  visible: boolean; onClose: () => void; sessionId: string; moveId?: string; exerciseName: string; exclude: string[]; onDone: () => void;
  /** Offered when nothing fits: skip the exercise for today. */
  onSkip?: () => Promise<void>;
}) {
  const coach = useCoach();
  const [scope, setScope] = useState<'today' | 'block'>('today');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useOptions(moveId, visible, { exclude });
  const pick = async (o: SwapOption) => {
    if (busy || !moveId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await coach.swapInSession(sessionId, moveId, o.moveId, { scope });
      if (r.ok) { onDone(); onClose(); } else setError(r.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not swap.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <ScrollView style={{ maxHeight: 560 }}>
        <Label>{`Swap ${exerciseName}`}</Label>
        {options && options.length > 0 ? (
          <View style={{ marginVertical: 14 }}>
            <Segmented
              accessibilityLabel="How long to swap for"
              options={[{ value: 'today', label: 'Just today' }, { value: 'block', label: 'Rest of the block' }]}
              value={scope}
              onChange={setScope}
            />
          </View>
        ) : <View style={{ height: 14 }} />}
        {options === null ? <Body tone="ink3">Looking for swaps.</Body> : null}
        {options?.length === 0 ? (
          <>
            <Body tone="ink3">Nothing else fits your equipment and limits.</Body>
            <View style={{ marginTop: 12 }}>
              <Row title={onSkip ? 'Skip it today' : 'Keep it'} onPress={() => { onClose(); void onSkip?.(); }} />
            </View>
          </>
        ) : null}
        {options?.map((o) => <Row key={o.moveId} title={o.name} hint={o.reason} onPress={() => void pick(o)} />)}
        {error ? <Body size="secondary" tone="warn" style={{ marginTop: 12 }}>{error}</Body> : null}
      </ScrollView>
    </Sheet>
  );
}

/** Pain: where, then stop the exercise and/or swap it. The tap is stored before anything else happens. */
export function PainSheet({ visible, onClose, sessionId, moveId, exerciseName, unlogged, exclude, onPain, onStop, onDone }: {
  visible: boolean; onClose: () => void; sessionId: string; moveId?: string; exerciseName: string; unlogged: number; exclude: string[];
  onPain: (area: BodyArea) => Promise<void>; onStop: () => Promise<void>; onDone: () => void;
}) {
  const { palette } = useTheme();
  const coach = useCoach();
  const [area, setArea] = useState<BodyArea | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useOptions(moveId, visible, { because: 'pain', ...(area ? { area } : {}), exclude }, area !== null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!visible) { setArea(null); setError(null); }
  }, [visible]);

  const choose = async (a: BodyArea) => {
    setArea(a);
    try { await onPain(a); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save that.'); }
  };
  const swap = async (o: SwapOption) => {
    if (busy || !moveId || !area) return;
    setBusy(true);
    try {
      const r = await coach.swapInSession(sessionId, moveId, o.moveId, { scope: 'today', because: 'pain', area });
      if (r.ok) { onDone(); onClose(); } else setError(r.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not swap.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet scroll={false} visible={visible} onClose={onClose}>
      <ScrollView style={{ maxHeight: 560 }}>
        {area === null ? (
          <>
            <Label>{`Where does ${exerciseName} hurt?`}</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              {BODY_AREAS.map((a) => (
                <Pill key={a} label={cap(areaWord(a))} height={56} onPress={() => void choose(a)} accessibilityLabel={`Pain in your ${areaWord(a)}`} />
              ))}
            </View>
          </>
        ) : (
          <>
            <Label color={palette.warn}>{`Pain in your ${areaWord(area)}`}</Label>
            <Body size="secondary" tone="ink2" style={{ marginTop: 6 }}>Noted. The coach goes easier on it from here.</Body>
            <View style={{ marginTop: 12 }}>
              {unlogged > 0 ? <Row title="Stop this exercise" hint="Skips the sets you have not done." onPress={() => void onStop().then(onClose)} /> : null}
              {options === null ? <Body tone="ink3" style={{ paddingVertical: 12 }}>Looking for swaps.</Body> : null}
              {options && options.length > 0 ? <Label style={{ marginTop: 16 }}>Swap for</Label> : null}
              {options?.map((o) => <Row key={o.moveId} title={o.name} hint={o.reason} onPress={() => void swap(o)} />)}
              <Row title="Keep going" onPress={onClose} />
            </View>
          </>
        )}
        {error ? <Body size="secondary" tone="warn" style={{ marginTop: 12 }}>{error}</Body> : null}
      </ScrollView>
    </Sheet>
  );
}
