// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Consent before the first message.
// Stored in kv `honk.consent.repr` as { v, choice, at, adult }. Nothing is pre-selected; withdrawing stops every request.
import type { KvRepo } from '../data/repo'

export const CONSENT_KEY = 'honk.consent.repr'
/** Bump when what is sent, or to whom, changes: everyone is asked again. */
export const CONSENT_VERSION = 2

/**
 * The words about the model. They must match the model the server uses (Claude Haiku 5.5 via Vercel AI Gateway,
 * Amazon Bedrock only, EU, per-request zero data retention and no training, each reply's routing verified) and the provider's real terms. Approved wording
 * 2026-11-20; the live routing check passed the same day. Changing provider means new words and a
 * CONSENT_VERSION bump, and RETENTION_CONFIRMED goes back to false (which hides Ask coach) until the new
 * words are confirmed.
 */
export const CONSENT_PROVIDER = {
  provider: 'Amazon Web Services in the EU, reached through Vercel',
  retention:
    "Amazon and Vercel don't use it to train models and run under zero-retention terms; Vercel records only usage details such as token counts and timing. Anthropic, the model's maker, never receives it.",
} as const
export const RETENTION_CONFIRMED = true
/**
 * Ask coach (chat, consent, sign-in for it) is hidden everywhere until the consent wording is confirmed. Keep it tied to
 * RETENTION_CONFIRMED: scripts/build-apk.sh refuses to build if it is not.
 */
export const ASK_COACH_ENABLED = RETENTION_CONFIRMED

export interface ConsentRecord {
  v: number
  choice: 'yes' | 'no'
  at: number
  /** v2: the person confirmed they are 18 or older by tapping the consent button. Only ever true with choice 'yes'. */
  adult?: boolean
}

export const CONSENT_TEXT = {
  label: 'Goosie',
  title: 'Goosie reads what you allow',
  body: (p: { provider: string; retention: string } = CONSENT_PROVIDER) =>
    `Goosie is an AI. To answer you, it sends what you type, the memories you kept and your training in Repr (your plan, your recent workouts and runs, how they felt and any pain you logged) to an AI model. It doesn't send your name or email. The model runs at ${p.provider}. ${p.retention} Your chats and memories stay on this phone. You can see exactly what was sent in You, and stop at any time.`,
  age: 'Goosie is for people 18 and older.',
  no: 'Not now',
  yes: "I'm 18 or older, start Goosie",
} as const

export function consentValid(rec: ConsentRecord | null): boolean {
  return rec !== null && rec.choice === 'yes' && rec.v === CONSENT_VERSION && rec.adult === true
}

export async function readConsent(kv: Pick<KvRepo, 'get'>): Promise<ConsentRecord | null> {
  const raw = await kv.get<unknown>(CONSENT_KEY, null)
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<ConsentRecord>
  if ((r.choice !== 'yes' && r.choice !== 'no') || typeof r.v !== 'number' || typeof r.at !== 'number') return null
  return { v: r.v, choice: r.choice, at: r.at, ...(typeof r.adult === 'boolean' ? { adult: r.adult } : {}) }
}

export async function writeConsent(kv: Pick<KvRepo, 'set'>, choice: 'yes' | 'no', now: number = Date.now()): Promise<ConsentRecord> {
  const rec: ConsentRecord = { v: CONSENT_VERSION, choice, at: now, adult: choice === 'yes' }
  await kv.set(CONSENT_KEY, rec)
  return rec
}
