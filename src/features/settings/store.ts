// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Database-side operations of the settings screen. Still free of react-native, so tests run them on node:sqlite. */
import type { Db } from '../../data/db'
import type { Repos } from '../../data/repo'
import { exportCsv, exportJson } from '../../data/export'
import { importAuto } from '../../data/import'
import { importSessions } from '../../data/import/toRepo'
import { type ExportKind, WIPE_TABLES, summarizeImport, toExportSessions, type ImportReport } from './logic'

/** Parse a picked file and write it. Never throws on bad content; the report says what happened. */
export async function runImport(repos: Pick<Repos, 'exercises' | 'sessions'>, text: string): Promise<ImportReport> {
  const parsed = importAuto(text)
  const summary = await importSessions(repos, parsed.sessions, parsed.warnings)
  return summarizeImport(summary)
}

/** Every completed session, oldest first, as export text. */
export async function buildExport(repos: Pick<Repos, 'sessions'>, kind: ExportKind): Promise<{ text: string; sessions: number }> {
  const list = await repos.sessions.list({ limit: 1_000_000 })
  const full = []
  for (const row of list) {
    const s = await repos.sessions.get(row.id)
    if (s) full.push(s)
  }
  full.sort((a, b) => a.startedAt - b.startedAt)
  const sessions = toExportSessions(full)
  return { text: kind === 'json' ? exportJson(sessions) : exportCsv(sessions), sessions: sessions.length }
}

/** Size of the database file: pages in use times page size. */
export async function storageBytes(db: Db): Promise<number> {
  const pages = await db.get<{ page_count: number }>('PRAGMA page_count')
  const size = await db.get<{ page_size: number }>('PRAGMA page_size')
  return (pages?.page_count ?? 0) * (size?.page_size ?? 0)
}

/** Erase your data: sessions, plans, programs, check-ins, profile, settings and custom or imported exercises. The built-in catalog stays. */
export async function deleteAllLocalData(db: Db): Promise<void> {
  await db.transaction(async () => {
    for (const t of WIPE_TABLES) await db.run(`DELETE FROM ${t}`)
    await db.run(`DELETE FROM exercise WHERE source <> 'built-in'`)
  })
  await db.exec('VACUUM').catch(() => {})
}
