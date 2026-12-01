// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** The launcher icon sets of Repr: ids and labels must match the `@goose/app-icons` entry in app.json (a test checks). */
export const ICON_SETS = [
  { id: 'clay', label: 'Clay' },
  { id: 'cutout', label: 'Cutout' },
  { id: 'monogram', label: 'Monogram' },
] as const

export type IconSetId = (typeof ICON_SETS)[number]['id']

/** The label of an icon set id, for the row in You. Unknown ids read as the default set. */
export function iconLabel(id: string): string {
  return (ICON_SETS.find((s) => s.id === id) ?? ICON_SETS[0]).label
}
