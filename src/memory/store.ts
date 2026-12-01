// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The memory store. One store per repository set, like `coachFor`: the chat's tool loop and the
 * screens share it. Rules kept here, not in the repo: text is trimmed and capped at 160 characters, a limit link only
 * belongs to a body memory, delete is soft with an undo window, and purge removes what stayed deleted or ended.
 */
import { useMemo } from 'react'
import type { useRepos as UseRepos } from '../app/_db'
import type { Repos } from '../data/repo'
import type { MemoryRepo } from '../data/repo/memory'
import { deviceUtcOffset } from '../coach/engine'
import { MEMORY_TEXT_MAX, UNDO_MS, type MemoryDraft, type MemoryKind, type MemoryStore } from '../goosie/contracts'
import { addDays, isDay, localDay } from './dates'

/**
 * A soft-deleted row is hard-deleted only once it is older than this: twice the Undo window. The Undo bar is armed when the
 * screen has reloaded after the delete, which can be later than the delete itself, so purging at exactly UNDO_MS could
 * remove a row whose Undo is still showing.
 */
export const PURGE_AFTER_MS = 2 * UNDO_MS

export const MEMORY_KINDS: readonly MemoryKind[] = ['body', 'food', 'training', 'life', 'correction']

export interface MemoryStoreOptions {
  /** Purge once now and again after each Undo window (the app does; tests call `purge` themselves). */
  autoPurge?: boolean
  now?: () => number
}

/** Trim, collapse white space, cap at 160 characters (on a word edge when one is near). */
export function cleanText(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  if (t.length <= MEMORY_TEXT_MAX) return t
  const cut = t.slice(0, MEMORY_TEXT_MAX)
  const sp = cut.lastIndexOf(' ')
  return (sp > MEMORY_TEXT_MAX - 20 ? cut.slice(0, sp) : cut).trimEnd()
}

function checkDraft(d: Partial<MemoryDraft>, full: boolean): void {
  if (full || d.text !== undefined) {
    if (!d.text || !cleanText(d.text)) throw new Error('A memory needs some text.')
  }
  if (d.kind !== undefined && !MEMORY_KINDS.includes(d.kind)) throw new Error(`Unknown memory kind: ${d.kind}`)
  if (full && d.kind === undefined) throw new Error('A memory needs a kind.')
  for (const k of ['startsOn', 'endsOn'] as const) {
    if (d[k] !== undefined && !isDay(d[k]!)) throw new Error(`${k} must be a YYYY-MM-DD day.`)
  }
}

function normalize<T extends Partial<MemoryDraft>>(d: T): T {
  const out: Partial<MemoryDraft> = { ...d }
  if (out.text !== undefined) out.text = cleanText(out.text)
  if (out.kind !== undefined && out.kind !== 'body') out.limitArea = undefined
  return out as T
}

export function createMemoryStore(repo: MemoryRepo, opts: MemoryStoreOptions = {}): MemoryStore {
  const clock = opts.now ?? Date.now
  const today = (): string => localDay(clock(), deviceUtcOffset(clock()))
  const purgeSoon = (): void => {
    if (opts.autoPurge) setTimeout(() => { void store.purge(clock(), today()).catch(() => {}) }, PURGE_AFTER_MS + 100)
  }

  const store: MemoryStore = {
    current: (day) => repo.listCurrent(day),
    all: () => repo.list(),
    async add(d, source, now) {
      checkDraft(d, true)
      const n = normalize(d) as MemoryDraft
      if (n.startsOn && n.endsOn && n.endsOn < n.startsOn) throw new Error('The end day is before the start day.')
      return repo.insert(n, source, now)
    },
    async update(id, patch, now) {
      checkDraft(patch, false)
      const was = await repo.get(id)
      if (!was) return null
      const n = normalize(patch)
      // A limit link only belongs to a body memory, whichever way the kind ends up.
      if ((n.kind ?? was.kind) !== 'body') n.limitArea = undefined
      const startsOn = 'startsOn' in n ? n.startsOn : was.startsOn
      const endsOn = 'endsOn' in n ? n.endsOn : was.endsOn
      if (startsOn && endsOn && endsOn < startsOn) throw new Error('The end day is before the start day.')
      // repo.patch clears a column whose key is present with undefined, and leaves absent keys alone
      return repo.patch(id, n, now)
    },
    async remove(id) {
      await repo.softDelete(id)
      purgeSoon()
    },
    restore: (id) => repo.restore(id),
    async forgetAll(now) {
      const ids = await repo.softDeleteAll(now)
      if (ids.length) purgeSoon()
      return ids
    },
    restoreAll: (ids) => repo.restoreMany(ids),
    async purge(now, day) {
      await repo.purge(now - PURGE_AFTER_MS, addDays(day, -1))
    },
    count: (day) => repo.countCurrent(day),
  }
  if (opts.autoPurge) void store.purge(clock(), today()).catch(() => {})
  return store
}

const stores = new WeakMap<Repos, MemoryStore>()

/** One memory store per repository set, outside React, so the chat's tool loop and the screens share it. */
export function memoryStoreFor(repos: Repos): MemoryStore {
  let s = stores.get(repos)
  if (!s) {
    s = createMemoryStore(repos.memory, { autoPurge: true })
    stores.set(repos, s)
  }
  return s
}

export function useMemoryStore(): MemoryStore {
  // Required here, not imported at the top: the unit tests load this file in plain node, where the app's data context
  // (expo-router) cannot be imported. Metro resolves the require like an import.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useRepos } = require('../app/_db') as { useRepos: typeof UseRepos }
  const repos = useRepos()
  return useMemo(() => memoryStoreFor(repos), [repos])
}
