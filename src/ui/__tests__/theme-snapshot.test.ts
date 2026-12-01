// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { accentTextFor, palettes, slab, slabColors } from '@goose/tokens';
import { makeTheme } from '@goose/ui-native/logic';

// The real makeTheme (pure, from the kit's logic entry), pinned by a snapshot so "no behaviour change" stays checked.
const reprTheme = (name: 'dark' | 'light') => ({
  ...makeTheme(name, 'repr'),
  slabColors: slabColors(slab, palettes[name], 'repr'),
});

describe('repr theme snapshot (identical after the move to @goose/tokens, except token additions)', () => {
  it('dark', () => expect(reprTheme('dark')).toMatchSnapshot());
  it('light', () => expect(reprTheme('light')).toMatchSnapshot());
  it('accent text for repr on paper and on black', () => {
    expect(accentTextFor('repr', 'light')).toMatchSnapshot();
    expect(accentTextFor('repr', 'dark')).toMatchSnapshot();
  });
});
