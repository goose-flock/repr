// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Which tabs carry the "Tell Goosie…" bar, and what it sends. Pure, so it is tested.
export type ComposerFrom = 'today' | 'program'

const FROM: ReadonlyMap<string, ComposerFrom> = new Map([['index', 'today'], ['plans', 'program']])

/** The bar sits above the tabs on Today (`index`) and Plans only, never on History or You. */
export function showsComposer(routeName: string): boolean {
  return FROM.has(routeName)
}

/** The context the chat opens with: `today` on Today, `program` on Plans. */
export function composerFrom(routeName: string): ComposerFrom | null {
  return FROM.get(routeName) ?? null
}
