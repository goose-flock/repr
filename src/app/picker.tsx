// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Body, Label, Pill, Screen, Segmented, fontFamily, target, useTheme } from '@/ui';
import { useRepos } from '@/features/plans/useRepos';
import { Chip } from '@/features/plans/parts';
import { setPickerResult } from '@/features/plans/pickerResult';
import {
  CUSTOM_TYPES, EQUIPMENT, MUSCLES, canCreateCustom, equipmentLabel, exerciseMeta, filterByMuscle, muscleLabel,
} from '@/features/plans/logic';
import type { Exercise, MeasurementType } from '@/data/repo/exercise';

const MAX_ROWS = 150;

/**
 * Exercise picker. Params: requestId (required, see features/plans/pickerResult.ts for the contract),
 * muscle (optional preselected filter). Search is ExerciseRepo.list({ search }) over the seeded catalog.
 */
export default function Picker() {
  const params = useLocalSearchParams<{ requestId?: string; muscle?: string }>();
  const requestId = String(params.requestId ?? '');
  const router = useRouter();
  const repos = useRepos();
  const { palette } = useTheme();

  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<string | null>(params.muscle ? String(params.muscle) : null);
  const [equipment, setEquipment] = useState<string | null>(null);
  const [results, setResults] = useState<Exercise[]>([]);
  const [total, setTotal] = useState(0);
  const [exact, setExact] = useState(false);
  const [creating, setCreating] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<MeasurementType>('weight_and_reps');
  const run = useRef(0);

  useEffect(() => {
    const mine = ++run.current;
    (async () => {
      const all = await repos.exercises.list({ search: query, equipmentType: equipment ?? undefined });
      if (mine !== run.current) return;
      const list = filterByMuscle(all, muscle);
      setTotal(list.length);
      setResults(list.slice(0, MAX_ROWS));
      setExact(!canCreateCustom(query, all));
    })().catch(() => {});
  }, [repos, query, muscle, equipment]);

  const choose = (e: Pick<Exercise, 'id' | 'name' | 'measurementType'>) => {
    setPickerResult({ requestId, exerciseId: e.id, name: e.name, measurementType: e.measurementType });
    router.back();
  };

  const createCustom = async () => {
    const name = customName.trim();
    if (!name) return;
    const e = await repos.exercises.createCustom({
      name,
      measurementType: customType,
      muscleTargets: muscle ? [muscle] : [],
      equipmentType: equipment ?? 'none',
    });
    choose(e);
  };

  const showCreate = query.trim().length > 0 && !exact;

  return (
    <Screen mode="theme" app="repr">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8 }}>
        <Body size="title">Exercises</Body>
        <Pill label="Cancel" height={44} onPress={() => router.back()} />
      </View>

      <TextInput
        accessibilityLabel="Search exercises"
        value={query}
        onChangeText={setQuery}
        placeholder="Search 800+ exercises"
        placeholderTextColor={palette.ink3}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={{ marginTop: 12, minHeight: target.min + 4, color: palette.ink, fontFamily: fontFamily.wordRegular, fontSize: 17, padding: 0, borderBottomWidth: 1, borderBottomColor: palette.hair }}
      />

      <View style={{ marginTop: 12 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
          <Chip label="All muscles" on={muscle === null} onPress={() => setMuscle(null)} />
          {MUSCLES.map((m) => (
            <Chip key={m} label={muscleLabel(m)} on={muscle === m} onPress={() => setMuscle(muscle === m ? null : m)} />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} style={{ marginTop: 8 }}>
          <Chip label="Any equipment" on={equipment === null} onPress={() => setEquipment(null)} />
          {EQUIPMENT.map((q) => (
            <Chip key={q} label={equipmentLabel(q)} on={equipment === q} onPress={() => setEquipment(equipment === q ? null : q)} />
          ))}
        </ScrollView>
      </View>

      {creating ? (
        <View style={{ marginTop: 16 }}>
          <Label>New exercise</Label>
          <TextInput
            accessibilityLabel="Exercise name"
            value={customName}
            onChangeText={setCustomName}
            placeholder="Name"
            placeholderTextColor={palette.ink3}
            autoFocus
            style={{ minHeight: target.min + 4, color: palette.ink, fontFamily: fontFamily.wordMedium, fontSize: 17, padding: 0, borderBottomWidth: 1, borderBottomColor: palette.hair }}
          />
          <View style={{ marginTop: 12 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Segmented options={CUSTOM_TYPES} value={customType} onChange={setCustomType} accessibilityLabel="What it measures" />
            </ScrollView>
          </View>
          <Body size="secondary" tone="ink3" style={{ marginTop: 8 }}>
            {muscle ? `Muscle: ${muscleLabel(muscle)}. ` : ''}Equipment: {equipmentLabel(equipment ?? 'none')}. Set by the chips above.
          </Body>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
            <Pill label="Create and use" inverted height={target.min} onPress={() => void createCustom()} />
            <Pill label="Back" height={target.min} onPress={() => setCreating(false)} />
          </View>
        </View>
      ) : (
        <FlatList
          style={{ flex: 1, marginTop: 8 }}
          data={results}
          keyExtractor={(e) => e.id}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCustomName(query.trim());
                setCreating(true);
              }}
              style={{ minHeight: 56, justifyContent: 'center' }}
            >
              <Label tone="ink">{showCreate ? `Create "${query.trim()}"` : 'Create custom exercise'}</Label>
            </Pressable>
          }
          ListEmptyComponent={
            <Body size="secondary" tone="ink2" style={{ paddingVertical: 16 }}>
              Nothing matches. Create it as your own exercise.
            </Body>
          }
          ListFooterComponent={total > MAX_ROWS ? <Body size="secondary" tone="ink3" style={{ paddingVertical: 16 }}>{total - MAX_ROWS} more. Type to narrow.</Body> : <View style={{ height: 32 }} />}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${item.name}`}
              onPress={() => choose(item)}
              style={({ pressed }) => ({ minHeight: 64, justifyContent: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.hair2, opacity: pressed ? 0.6 : 1 })}
            >
              <Body strong numberOfLines={1}>{item.name}</Body>
              <Body size="secondary" tone="ink3" numberOfLines={1}>{exerciseMeta(item)}</Body>
            </Pressable>
          )}
        />
      )}
    </Screen>
  );
}
