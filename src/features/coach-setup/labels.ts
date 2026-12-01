// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Words and fixed lists for coach setup and the program view. Plain, short, no jargon. Pure data: no react-native.
import type { Archetype, BodyArea, Equipment, Level } from '../../coach/types'

export const GOALS: readonly { value: Archetype; title: string; sub: string }[] = [
  { value: 'hybrid', title: 'Hybrid', sub: 'Strong and fit, runs included' },
  { value: 'strength', title: 'Strength', sub: 'Lift more on the big movements' },
  { value: 'hypertrophy', title: 'Muscle', sub: 'Build size' },
  { value: 'general', title: 'General fitness', sub: 'Feel good, no big target' },
  { value: 'endurance', title: 'Endurance', sub: 'Run further and longer' },
  { value: 'calisthenics', title: 'Calisthenics skills', sub: 'Pull-ups, dips, handstands' },
]

export const goalTitle = (a: Archetype): string => GOALS.find((g) => g.value === a)?.title ?? a

/** Archetypes whose programs include runs; their level step asks about running. */
export const goalHasRuns = (a: Archetype): boolean => a === 'hybrid' || a === 'endurance' || a === 'general'

/** Everything the user can have. 'none' is not a chip: no chips means nothing. */
export const EQUIPMENT_CHIPS: readonly Equipment[] = [
  'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell', 'barbell', 'rack',
  'cable', 'machines', 'treadmill', 'bike', 'rower',
]

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  none: 'Nothing', pullup_bar: 'Pull-up bar', rings: 'Rings', dip_bars: 'Dip bars', bench: 'Bench', box: 'Box', bands: 'Bands',
  jump_rope: 'Jump rope', dumbbells: 'Dumbbells', kettlebell: 'Kettlebell', barbell: 'Barbell', rack: 'Rack', cable: 'Cables',
  machines: 'Machines', treadmill: 'Treadmill', bike: 'Bike', rower: 'Rower',
}

export type PresetId = 'nothing' | 'bar_rings' | 'dumbbells' | 'full_gym'

export const EQUIPMENT_PRESETS: readonly { id: PresetId; label: string; equipment: readonly Equipment[] }[] = [
  { id: 'nothing', label: 'Nothing', equipment: [] },
  { id: 'bar_rings', label: 'Bar and rings', equipment: ['pullup_bar', 'rings'] },
  { id: 'dumbbells', label: 'Dumbbells only', equipment: ['dumbbells', 'bench'] },
  {
    id: 'full_gym', label: 'Full gym',
    equipment: ['pullup_bar', 'dip_bars', 'bench', 'box', 'bands', 'dumbbells', 'kettlebell', 'barbell', 'rack', 'cable', 'machines', 'treadmill', 'bike', 'rower'],
  },
]

export const AREAS: readonly BodyArea[] = ['neck', 'shoulder', 'elbow', 'wrist', 'lower_back', 'hip', 'knee', 'ankle']
export const AREA_LABEL: Record<BodyArea, string> = {
  neck: 'Neck', shoulder: 'Shoulder', elbow: 'Elbow', wrist: 'Wrist', lower_back: 'Lower back', hip: 'Hip', knee: 'Knee', ankle: 'Ankle',
}

export const LEVELS: readonly { value: Level; title: string; sub: string }[] = [
  { value: 'beginner', title: 'Beginner', sub: 'New to this, or back after a long break' },
  { value: 'intermediate', title: 'Intermediate', sub: 'A year or more, the basics feel normal' },
  { value: 'advanced', title: 'Advanced', sub: 'Several years, you know your numbers' },
]
export const levelTitle = (l: Level): string => LEVELS.find((x) => x.value === l)?.title ?? l

export const DAY_CHOICES = [2, 3, 4, 5, 6] as const
export const MINUTE_CHOICES = [20, 30, 45, 60, 75, 90] as const
export const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

/** The minute choices, plus the user's own value when it is not one of them (a program made elsewhere). */
export function minuteOptions(current: number): number[] {
  const all = new Set<number>([...MINUTE_CHOICES, current])
  return [...all].sort((a, b) => a - b)
}

/** The nearest allowed minute choice. */
export function snapMinutes(m: number): number {
  return MINUTE_CHOICES.reduce((best, c) => (Math.abs(c - m) < Math.abs(best - m) ? c : best), MINUTE_CHOICES[2])
}
