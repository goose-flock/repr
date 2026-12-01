// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Database access. The adapter interface, migration runner and drivers live in @goose/data-core;
 * this file binds them to Repr's schema. Tests open an in-memory database through ./testDb.
 */
import { openMigrated, type Db } from '@goose/data-core'
import { openExpoDb } from '@goose/data-core/expo'
import { MIGRATIONS } from './schema'

export type { Db, Row, SqlValue } from '@goose/data-core'

/** Open the on-device database (expo-sqlite) and migrate it. */
export function openDb(name = 'repr.db'): Promise<Db> {
  return openMigrated(() => openExpoDb(name), MIGRATIONS)
}
