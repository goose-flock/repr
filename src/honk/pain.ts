// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Pain is never left to the model. When the typed message holds a pain
// word, the composer offers two one-tap actions before sending. The message is still sent.
import type { BodyArea } from '../coach/types'

const PAIN = /\b(?:pain|pains|painful|hurt|hurts|hurting|sharp|twinge|twinges|injur(?:y|ies|ed|e)|swollen|swelling|ache|aches|aching|achy|sprain|sprains|sprained)\b/i

export function hasPainWords(text: string): boolean {
  return PAIN.test(text)
}

export const BODY_AREAS: { area: BodyArea; label: string }[] = [
  { area: 'neck', label: 'Neck' },
  { area: 'shoulder', label: 'Shoulder' },
  { area: 'elbow', label: 'Elbow' },
  { area: 'wrist', label: 'Wrist' },
  { area: 'lower_back', label: 'Lower back' },
  { area: 'hip', label: 'Hip' },
  { area: 'knee', label: 'Knee' },
  { area: 'ankle', label: 'Ankle' },
]

const AREA_WORDS: [RegExp, BodyArea][] = [
  [/\bneck\b/i, 'neck'],
  [/\bshoulders?\b/i, 'shoulder'],
  [/\belbows?\b/i, 'elbow'],
  [/\bwrists?\b/i, 'wrist'],
  [/\b(?:lower back|back)\b/i, 'lower_back'],
  [/\bhips?\b/i, 'hip'],
  [/\bknees?\b/i, 'knee'],
  [/\bankles?\b/i, 'ankle'],
]

/** The area a message talks about, to preselect in the picker. The user can change it. */
export function guessArea(text: string): BodyArea | null {
  for (const [re, area] of AREA_WORDS) if (re.test(text)) return area
  return null
}

export function areaLabel(area: BodyArea): string {
  return BODY_AREAS.find((a) => a.area === area)?.label.toLowerCase() ?? area
}
