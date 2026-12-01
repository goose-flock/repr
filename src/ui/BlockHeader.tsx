// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { View } from 'react-native';
import { Body, Label } from '@goose/ui-native';
import { blockHeaderText, type BlockSpec } from './logic';

export interface BlockHeaderProps {
  spec: BlockSpec;
  /** 1-based block number, shown as "01". */
  index?: number;
  /** Exercise or block name under the label: "Barbell back squat". */
  title?: string;
}

/** `01 · STRAIGHT SETS · 4 × 5` over the name. One renderer: the block type only changes the label. */
export function BlockHeader({ spec, index, title }: BlockHeaderProps) {
  return (
    <View style={{ paddingTop: 12, paddingBottom: 8 }} accessibilityRole="header">
      <Label>{blockHeaderText(spec, index)}</Label>
      {title ? (
        <Body size="title" style={{ marginTop: 4 }}>
          {title}
        </Body>
      ) : null}
    </View>
  );
}
