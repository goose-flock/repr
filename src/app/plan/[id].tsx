// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Body, Figure, Label, Pill, Screen, Slab, fontFamily, target, useTheme } from '@/ui';
import { useRepos } from '@/features/plans/useRepos';
import { NumField, TextButton } from '@/features/plans/parts';
import { newRequestId, usePickerResult } from '@/features/plans/pickerResult';
import {
  BLOCK_CHOICES, blockFieldsFor, blockLabel, displayToKg, displayToM, emptyDraft, exerciseCount, fieldsFor, fromWorkout,
  kgToDisplay, mToDisplay, move, newBlock, newExercise, setsText, targetFigure, toWorkoutInput, validateDraft,
  type Draft, type DraftBlock, type DraftExercise, type FieldKey, type Units,
} from '@/features/plans/logic';
import type { BlockType } from '@/data/repo/workout';

interface ExMeta {
  name: string;
  measurementType: string;
}

/** Minimal workout editor: name, blocks, exercises with targets, reorder, save. id = "new" for a new one. */
export default function PlanEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const repos = useRepos();
  const { palette } = useTheme();
  const isNew = id === 'new';

  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [meta, setMeta] = useState<Record<string, ExMeta>>({});
  const [units, setUnits] = useState<Units>({ weight: 'kg', distance: 'km' });
  const [restSec, setRestSec] = useState(90);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [showError, setShowError] = useState(false);
  const [loaded, setLoaded] = useState(isNew);
  const [requestId] = useState(newRequestId);
  const pickFor = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const s = await repos.profile.getSettings();
      if (!live) return;
      setUnits({ weight: s.weightUnit, distance: s.distanceUnit });
      setRestSec(s.defaultRestSec);
      if (isNew) return;
      const w = await repos.workouts.get(String(id));
      if (!w || !live) return;
      const ids = [...new Set(w.blocks.flatMap((b) => b.exercises.map((e) => e.exerciseId)))];
      const found = await Promise.all(ids.map((x) => repos.exercises.get(x)));
      if (!live) return;
      setMeta(Object.fromEntries(ids.map((x, i) => [x, { name: found[i]?.name ?? 'Unknown exercise', measurementType: found[i]?.measurementType ?? 'weight_and_reps' }])));
      setDraft(fromWorkout(w));
      setLoaded(true);
    })().catch(() => setLoaded(true));
    return () => {
      live = false;
    };
  }, [repos, id, isNew]);

  usePickerResult(requestId, (r) => {
    const key = pickFor.current;
    if (!key) return;
    setMeta((m) => ({ ...m, [r.exerciseId]: { name: r.name, measurementType: r.measurementType } }));
    setDraft((d) => ({
      ...d,
      blocks: d.blocks.map((b) => (b.key === key ? { ...b, exercises: [...b.exercises, newExercise(r.exerciseId, r.measurementType, b.type, restSec)] } : b)),
    }));
  });

  const patchBlock = (key: string, f: (b: DraftBlock) => DraftBlock) => setDraft((d) => ({ ...d, blocks: d.blocks.map((b) => (b.key === key ? f(b) : b)) }));
  const patchEx = (bk: string, ek: string, patch: Partial<DraftExercise>) =>
    patchBlock(bk, (b) => ({ ...b, exercises: b.exercises.map((e) => (e.key === ek ? { ...e, ...patch } : e)) }));

  const addBlock = (t: BlockType) => {
    const b = newBlock(t);
    setDraft((d) => ({ ...d, blocks: [...d.blocks, b] }));
    setAdding(false);
    if (t !== 'run' && t !== 'continuous') {
      pickFor.current = b.key;
      router.push({ pathname: '/picker', params: { requestId } });
    }
  };

  const error = useMemo(() => validateDraft(draft), [draft]);
  const count = exerciseCount(draft);

  const save = async () => {
    if (error) {
      setShowError(true);
      return;
    }
    await repos.workouts.save(toWorkoutInput(draft, restSec));
    router.back();
  };

  const remove = () =>
    Alert.alert('Delete this workout?', 'Past sessions keep their history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void repos.workouts.remove(String(id)).then(() => router.back());
        },
      },
    ]);

  const field = (b: DraftBlock, e: DraftExercise, k: FieldKey) => {
    const set = (p: Partial<DraftExercise>) => patchEx(b.key, e.key, p);
    switch (k) {
      case 'sets': return <NumField key={k} label="Sets" kind="int" value={e.sets} onChange={(v) => set({ sets: v })} />;
      case 'reps': return <NumField key={k} label="Reps" kind="int" value={e.repsMin} onChange={(v) => set({ repsMin: v })} />;
      case 'repsMax': return <NumField key={k} label="To" kind="int" value={e.repsMax} onChange={(v) => set({ repsMax: v })} />;
      case 'time': return <NumField key={k} label="Time" kind="duration" value={e.durationSec} onChange={(v) => set({ durationSec: v })} />;
      case 'distance': return <NumField key={k} label="Dist" unit={units.distance} kind="decimal" value={mToDisplay(e.distanceM, units.distance)} onChange={(v) => set({ distanceM: displayToM(v, units.distance) })} />;
      case 'load': return <NumField key={k} label="Load" unit={units.weight} kind="decimal" value={kgToDisplay(e.loadKg, units.weight)} onChange={(v) => set({ loadKg: displayToKg(v, units.weight) })} />;
      case 'rest': return <NumField key={k} label="Rest" kind="duration" value={e.restSec} onChange={(v) => set({ restSec: v })} />;
      case 'work': return <NumField key={k} label="Work" kind="duration" value={e.workSec} onChange={(v) => set({ workSec: v })} />;
      case 'restAfter': return <NumField key={k} label="Rest" kind="duration" value={e.restAfterSec} onChange={(v) => set({ restAfterSec: v })} />;
    }
  };

  const blockField = (b: DraftBlock, k: ReturnType<typeof blockFieldsFor>[number]) => {
    switch (k) {
      case 'rounds': return <NumField key={k} label="Rounds" kind="int" value={b.rounds} onChange={(v) => patchBlock(b.key, (x) => ({ ...x, rounds: v }))} />;
      case 'laps': return <NumField key={k} label="Laps" kind="int" value={b.rounds} onChange={(v) => patchBlock(b.key, (x) => ({ ...x, rounds: v }))} />;
      case 'blockTime': return <NumField key={k} label="Time" kind="duration" value={b.targetDurationSec} onChange={(v) => patchBlock(b.key, (x) => ({ ...x, targetDurationSec: v }))} />;
      case 'blockDistance': return <NumField key={k} label="Dist" unit={units.distance} kind="decimal" value={mToDisplay(b.targetDistanceM, units.distance)} onChange={(v) => patchBlock(b.key, (x) => ({ ...x, targetDistanceM: displayToM(v, units.distance) }))} />;
    }
  };

  return (
    <Screen
      mode="theme"
      app="repr"
      scroll
      footer={
        <Slab
          label="Save workout"
          figure={{ value: String(count), unit: count === 1 ? 'exercise' : 'exercises' }}
          hint={showError && error ? error : undefined}
          onPress={() => void save()}
        />
      }
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8 }}>
        <Label>{isNew ? 'New workout' : 'Workout'}</Label>
        <Pill label="Close" height={44} onPress={() => router.back()} />
      </View>

      <TextInput
        accessibilityLabel="Workout name"
        value={draft.name}
        onChangeText={(t) => setDraft((d) => ({ ...d, name: t }))}
        placeholder="Workout name"
        placeholderTextColor={palette.ink3}
        autoCapitalize="sentences"
        style={{ marginTop: 12, minHeight: 48, color: palette.ink, fontFamily: fontFamily.wordMedium, fontSize: 28, letterSpacing: -0.62, padding: 0, borderBottomWidth: 1, borderBottomColor: palette.hair }}
      />

      {!loaded ? null : (
        <>
          {draft.blocks.map((b, bi) => {
            const bf = blockFieldsFor(b.type);
            return (
              <View key={b.key} style={{ marginTop: 24 }}>
                <Label accessibilityRole="header">{blockLabel(b, bi + 1)}</Label>
                {bf.length > 0 ? (
                  <View style={{ flexDirection: 'row', gap: 20, marginTop: 8 }}>{bf.map((k) => blockField(b, k))}</View>
                ) : null}

                {b.exercises.map((e, ei) => {
                  const m = meta[e.exerciseId] ?? { name: 'Exercise', measurementType: 'weight_and_reps' };
                  const fig = targetFigure(e, m.measurementType, b.type, units);
                  const isOpen = open === e.key;
                  return (
                    <View key={e.key} style={{ borderTopWidth: 1, borderTopColor: palette.hair2, marginTop: ei === 0 ? 8 : 0 }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isOpen }}
                        accessibilityLabel={`${m.name}, edit targets`}
                        onPress={() => setOpen(isOpen ? null : e.key)}
                        style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}
                      >
                        <View style={{ flexShrink: 1, paddingRight: 12 }}>
                          <Body strong numberOfLines={2}>{m.name}</Body>
                          {setsText(e, b.type) ? <Body size="secondary" tone="ink3">{setsText(e, b.type)}</Body> : null}
                        </View>
                        <Figure {...fig} size="list" />
                      </Pressable>
                      {isOpen ? (
                        <View style={{ paddingBottom: 8 }}>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
                            {fieldsFor(b.type, m.measurementType).map((k) => field(b, e, k))}
                          </View>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginLeft: -12, marginTop: 4 }}>
                            <TextButton label="Up" disabled={ei === 0} onPress={() => patchBlock(b.key, (x) => ({ ...x, exercises: move(x.exercises, ei, -1) }))} />
                            <TextButton label="Down" disabled={ei === b.exercises.length - 1} onPress={() => patchBlock(b.key, (x) => ({ ...x, exercises: move(x.exercises, ei, 1) }))} />
                            <TextButton label="Remove" tone="warn" onPress={() => patchBlock(b.key, (x) => ({ ...x, exercises: x.exercises.filter((y) => y.key !== e.key) }))} />
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                })}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginLeft: -12, borderTopWidth: 1, borderTopColor: palette.hair2 }}>
                  {b.type !== 'run' && b.type !== 'continuous' ? (
                    <TextButton
                      label="Add exercise"
                      tone="ink"
                      onPress={() => {
                        pickFor.current = b.key;
                        router.push({ pathname: '/picker', params: { requestId } });
                      }}
                    />
                  ) : null}
                  <TextButton label="Block up" disabled={bi === 0} onPress={() => setDraft((d) => ({ ...d, blocks: move(d.blocks, bi, -1) }))} />
                  <TextButton label="Block down" disabled={bi === draft.blocks.length - 1} onPress={() => setDraft((d) => ({ ...d, blocks: move(d.blocks, bi, 1) }))} />
                  <TextButton label="Remove block" tone="warn" onPress={() => setDraft((d) => ({ ...d, blocks: d.blocks.filter((x) => x.key !== b.key) }))} />
                </View>
              </View>
            );
          })}

          <View style={{ marginTop: 24 }}>
            {adding ? (
              <View>
                <Label>Add a block</Label>
                {BLOCK_CHOICES.map((c) => (
                  <Pressable
                    key={c.type}
                    accessibilityRole="button"
                    onPress={() => addBlock(c.type)}
                    style={{ minHeight: 64, justifyContent: 'center', borderTopWidth: 1, borderTopColor: palette.hair2, marginTop: 0 }}
                  >
                    <Body strong>{c.title}</Body>
                    <Body size="secondary" tone="ink3">{c.hint}</Body>
                  </Pressable>
                ))}
                <TextButton label="Cancel" onPress={() => setAdding(false)} />
              </View>
            ) : (
              <Pill label="Add block" height={target.min} onPress={() => setAdding(true)} />
            )}
          </View>

          {!isNew ? (
            <View style={{ marginTop: 32, alignItems: 'flex-start' }}>
              <TextButton label="Delete workout" tone="warn" onPress={remove} />
            </View>
          ) : null}
          <View style={{ height: 96 }} />
        </>
      )}
    </Screen>
  );
}
