// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The catalog snapshot shipped in the app. Bump the import when assets/catalog gains a newer file.
import snapshot from '../../../assets/catalog/exercises.v10.json';

export const BUNDLED_CATALOG_VERSION = 10;
export const bundledCatalog = (): unknown => snapshot;
