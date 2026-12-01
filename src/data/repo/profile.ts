// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, bool, fromJson, makeCtx, newId, nn, softDelete, toJson, upsert } from './base'
import type { Db } from '../db'

export interface Profile {
  name?: string
  level?: 'beginner' | 'intermediate' | 'advanced'
  equipment: string[]
  daysPerWeek?: number
  sessionMinutes?: number
  preferredDays: number[]
  body: { heightCm?: number; weightKg?: number; injuries?: string[]; [k: string]: unknown }
  onboarded: boolean
}
export interface Goal {
  id: string
  archetype: string
  priority: number
  targetDate?: number
  note?: string
  active: boolean
}

export interface Settings {
  weightUnit: 'kg' | 'lb'
  distanceUnit: 'km' | 'mi'
  defaultRestSec: number
  keepAwake: boolean
  restTimerNotification: boolean
  haptics: boolean
  syncEnabled: boolean
  /** The "tap a number to change it" hint has been shown and used. */
  editHintSeen: boolean
}
export const DEFAULT_SETTINGS: Settings = {
  weightUnit: 'kg',
  distanceUnit: 'km',
  defaultRestSec: 90,
  keepAwake: true,
  restTimerNotification: true,
  haptics: true,
  syncEnabled: false,
  editHintSeen: false,
}

const PROFILE_ID = 'me'

export function createProfileRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  async function getProfile(): Promise<Profile> {
    const r = await db.get('SELECT * FROM profile WHERE id=? AND deleted=0', [PROFILE_ID])
    if (!r) return { equipment: [], preferredDays: [], body: {}, onboarded: false }
    return {
      name: nn(r.name as string | null), level: nn(r.level as Profile['level'] | null),
      equipment: fromJson(r.equipment, [] as string[]), daysPerWeek: nn(r.days_per_week as number | null),
      sessionMinutes: nn(r.session_minutes as number | null), preferredDays: fromJson(r.preferred_days, [] as number[]),
      body: fromJson(r.body, {}), onboarded: bool(r.onboarded),
    }
  }

  async function getGoals(): Promise<Goal[]> {
    const rows = await db.all('SELECT * FROM goal WHERE deleted=0 AND active=1 ORDER BY priority, updated_at')
    return rows.map((r) => ({
      id: r.id as string, archetype: r.archetype as string, priority: r.priority as number,
      targetDate: nn(r.target_date as number | null), note: nn(r.note as string | null), active: true,
    }))
  }

  return {
    getProfile,

    /** Merge a patch into the profile. */
    async saveProfile(patch: Partial<Profile>): Promise<Profile> {
      const cur = await getProfile()
      const p = { ...cur, ...patch, body: { ...cur.body, ...patch.body } }
      await upsert(ctx, 'profile', {
        id: PROFILE_ID, name: p.name ?? null, level: p.level ?? null, equipment: toJson(p.equipment),
        days_per_week: p.daysPerWeek ?? null, session_minutes: p.sessionMinutes ?? null,
        preferred_days: toJson(p.preferredDays), body: toJson(p.body), onboarded: p.onboarded ? 1 : 0,
      })
      return getProfile()
    },

    getGoals,
    /** The goal that matters most (lowest priority number). */
    async primaryGoal(): Promise<Goal | null> {
      return (await getGoals())[0] ?? null
    },
    async addGoal(g: { archetype: string; priority?: number; targetDate?: number; note?: string }): Promise<Goal> {
      const id = newId('gl_')
      const next = g.priority ?? ((await db.get<{ m: number | null }>('SELECT MAX(priority) m FROM goal WHERE deleted=0 AND active=1'))?.m ?? 0) + 1
      await upsert(ctx, 'goal', { id, archetype: g.archetype, priority: next, target_date: g.targetDate ?? null, note: g.note ?? null, active: 1 })
      return (await getGoals()).find((x) => x.id === id)!
    },
    async removeGoal(id: string): Promise<boolean> {
      return (await softDelete(ctx, 'goal', 'id=?', [id])) > 0
    },
    /** Make this the single main goal. */
    async setPrimaryGoal(id: string): Promise<void> {
      await db.transaction(async () => {
        const goals = await getGoals()
        if (!goals.some((g) => g.id === id)) throw new Error('No such goal')
        const order = [id, ...goals.filter((g) => g.id !== id).map((g) => g.id)]
        for (const [i, gid] of order.entries()) await db.run('UPDATE goal SET priority=?, updated_at=? WHERE id=?', [i + 1, ctx.now(), gid])
      })
    },

    async getSettings(): Promise<Settings> {
      const rows = await db.all<{ id: string; value: string }>('SELECT id, value FROM setting WHERE deleted=0')
      const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
      for (const r of rows) if (r.id in DEFAULT_SETTINGS) out[r.id] = fromJson(r.value, out[r.id])
      return out as unknown as Settings
    },
    async setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
      if (!(key in DEFAULT_SETTINGS)) throw new Error(`Unknown setting ${key}`)
      await upsert(ctx, 'setting', { id: key, value: toJson(value) })
    },
  }
}
export type ProfileRepo = ReturnType<typeof createProfileRepo>
