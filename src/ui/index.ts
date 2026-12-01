// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The shared kit lives in the @goose packages; this barrel keeps the '@/ui' imports working
// and adds the Repr-only parts.
export * from '@goose/tokens';
export * from '@goose/ui-native';
export { formatResult, slabLabel, blockHeaderText, type SlabIntent, type BlockSpec } from './logic';
export { SetRow, type SetRowProps } from './SetRow';
export { BlockHeader, type BlockHeaderProps } from './BlockHeader';
export { RestClock, type RestClockProps } from './RestClock';
