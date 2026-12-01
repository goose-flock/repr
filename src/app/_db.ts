// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * App bootstrap data: opens the on-device database once, migrates it, seeds the exercise catalog and
 * the variant ladders on first launch, and hands the repositories to every screen through context.
 *
 * Lives in src/app because the spec says so; the default export only keeps Expo Router (which treats
 * every file here as a route) from warning about a missing component. Nobody navigates to it.
 */
import { createContext, createElement, useContext, type ReactNode } from 'react'
import { Redirect } from 'expo-router'
import { openDb, type Db } from '../data/db'
import { createRepos, type Repos } from '../data/repo'
import { seedBundledCatalog } from '../data/catalog/firstLaunch'
import { setHapticsEnabled } from '@goose/ui-native'

export interface AppData {
  db: Db
  repos: Repos
}

let booting: Promise<AppData> | null = null

/** Open, migrate, seed. Runs once per process; every caller shares the same promise. Local only, never the network. */
export function bootstrapData(): Promise<AppData> {
  booting ??= (async () => {
    const db = await openDb()
    const repos = createRepos(db)
    await seedBundledCatalog(repos.exercises)
    const settings = await repos.profile.getSettings()
    setHapticsEnabled(settings.haptics)
    return { db, repos }
  })()
  // A failed boot may be retried by the next call.
  booting.catch(() => {
    booting = null
  })
  return booting
}

const DataContext = createContext<AppData | null>(null)

export function DataProvider({ value, children }: { value: AppData; children?: ReactNode }) {
  return createElement(DataContext.Provider, { value }, children)
}

function useData(): AppData {
  const v = useContext(DataContext)
  if (!v) throw new Error('useRepos/useDb used outside the data provider (src/app/_layout.tsx)')
  return v
}

/** The repositories. Never null: the root layout keeps the splash up until the database is ready. */
export function useRepos(): Repos {
  return useData().repos
}

export function useDb(): Db {
  return useData().db
}

export default function NotARoute() {
  return createElement(Redirect, { href: '/' })
}
