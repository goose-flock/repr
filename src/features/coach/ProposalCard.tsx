// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The proposal card: the engine's sentence, what changes, "Not now" and
 * "Apply", then "Applied · Undo" for 5 seconds. Used by re-plan, Today and the chat. Give it
 * `key={proposal.id}` when the proposal in a slot can change. The life of the card is in proposalCard.state.ts.
 *
 * A proposal that carries a preview (label, title, rows, week) is drawn as the Goosie card: a label row, a title, a
 * week strip, numbered rows with the engine's figures and a gold egg on a PR load, the orange engine sentence, and the
 * buttons. A proposal without one keeps the plain look. New props are all optional.
 */
import { useEffect, useReducer, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Body, DrainLine, Egg, Label, Pill, accentTextFor, fontFamily, flockOrange, tick, useTheme } from '@/ui'
import type { ApplyResult, ChangeProposal, ProposalRow } from '../../coach/m2'
import {
  STALE_NOTICE, UNDO_MS, applyKind, applyLabel, cardLabel, cardReduce, cardStatus, hasPreview, initialCard, parseFigure,
  weekRows, weekStrip, type CardPhase,
} from './proposalCard.state'

export interface ProposalCardProps {
  proposal: ChangeProposal
  /** Calls coach.apply; the card shows the result, a fresh proposal when the old one was stale, or the reason. */
  onApply: (p: ChangeProposal) => Promise<ApplyResult>
  onDecline: (p: ChangeProposal) => void
  /** Calls coach.undo within 5 seconds of a successful apply. */
  onUndo?: (p: ChangeProposal) => Promise<boolean>
  /** Already decided earlier in a chat thread: render as a quiet record. */
  decided?: 'applied' | 'declined'
  /** A program proposal is changed by talking: the left button reads "Change something", keeps the card open and calls this. */
  onChange?: () => void
  /** A number that goes up applies the proposal, as if Apply was tapped (the "Apply program" slab outside the card). */
  applyTick?: number
}

/** Whole seconds left of the Undo window while `active`, counting down from UNDO_MS. */
export function useUndoSeconds(active: boolean, ms: number = UNDO_MS): number {
  const total = Math.ceil(ms / 1000)
  const [left, setLeft] = useState(total)
  useEffect(() => {
    if (!active) return
    const t0 = Date.now()
    const id = setInterval(() => setLeft(Math.max(0, Math.ceil((ms - (Date.now() - t0)) / 1000))), 250)
    return () => clearInterval(id)
  }, [active, ms, total])
  return left
}

function Lines({ title, lines, tone }: { title: string; lines: string[]; tone: 'ink' | 'ink2' }) {
  if (!lines.length) return null
  return (
    <View style={{ gap: 4 }}>
      <Label>{title}</Label>
      {lines.map((l, i) => (
        <Body key={`${i}${l}`} size="secondary" tone={tone}>
          {l}
        </Body>
      ))}
    </View>
  )
}

function useAccents() {
  const { palette } = useTheme()
  return { repr: accentTextFor('repr', palette.name), runr: accentTextFor('runr', palette.name) }
}

function SessionRow({ row }: { row: ProposalRow }) {
  const { palette } = useTheme()
  const gold = useAccents().repr
  const f = parseFigure(row.figure)
  // a load with no number ("FIND YOUR WEIGHT") reads as a line under the name, not a squeezed column
  const wordLoad = f.load && !/\d/.test(f.load) ? f.load : undefined
  const load = wordLoad ? undefined : f.load
  return (
    <View
      accessible
      accessibilityLabel={`${row.name}${row.figure ? `, ${row.figure}` : ''}${row.pr ? ', matches your best' : ''}${row.note ? `, ${row.note}` : ''}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 50, borderTopWidth: 1, borderTopColor: palette.hair2 }}
    >
      <Egg state={row.pr ? 'done' : 'planned'} size={17} color={row.pr ? gold : undefined} label={null} />
      <View style={{ flex: 1, minWidth: '40%', paddingVertical: 8 }}>
        <Body>{row.name}</Body>
        {wordLoad ? <Body size="secondary" tone="ink3" style={{ marginTop: 2 }}>{wordLoad.charAt(0) + wordLoad.slice(1).toLowerCase()}</Body> : null}
        {row.note ? <Body size="secondary" tone="flock" strong style={{ fontSize: 13, marginTop: 2 }}>{row.note}</Body> : null}
      </View>
      {f.main ? (
        <Text style={{ fontFamily: fontFamily.numMedium, fontSize: 26, color: palette.ink2, includeFontPadding: false }}>{f.main}</Text>
      ) : null}
      {load ? <Label color={row.pr ? gold : palette.ink2} style={{ minWidth: 56, textAlign: 'right' }}>{load}</Label> : null}
    </View>
  )
}

function WeekDots({ proposal }: { proposal: ChangeProposal }) {
  const { palette } = useTheme()
  const accents = useAccents()
  const days = weekStrip(proposal.week ?? [])
  return (
    <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 14 }} accessibilityLabel="The week">
      {days.map((d, i) => (
        <View key={i} style={{ flex: 1, alignItems: 'center', gap: 8, minHeight: 44 }}>
          {d.kind === 'none' ? (
            <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 12, height: 2, backgroundColor: palette.ink3 }} />
            </View>
          ) : (
            <Egg state="planned" size={24} color={accents[d.kind]} label={null} />
          )}
          <Label tone="ink3">{d.letter}</Label>
        </View>
      ))}
    </View>
  )
}

function WeekRows({ proposal }: { proposal: ChangeProposal }) {
  const { palette } = useTheme()
  const accents = useAccents()
  return (
    <>
      {weekRows(proposal.week ?? []).map((r) => (
        <View
          key={r.day}
          accessible
          accessibilityLabel={`${r.day}, ${r.title}${r.right ? `, ${r.right}` : ''}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 52, borderTopWidth: 1, borderTopColor: palette.hair2 }}
        >
          <Label tone="ink3" style={{ width: 40 }}>{r.day}</Label>
          <Egg state="planned" size={17} color={accents[r.kind]} label={null} />
          <Body style={{ flex: 1 }}>{r.title}</Body>
          {r.right ? <Label tone="ink2">{r.right}</Label> : null}
        </View>
      ))}
    </>
  )
}

export function ProposalCard({ proposal, onApply, onDecline, onUndo, decided, onChange, applyTick }: ProposalCardProps) {
  const { palette } = useTheme()
  const [s, dispatch] = useReducer(cardReduce, undefined, () => initialCard(proposal, decided))
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  // The card owns its proposal: a stale one is replaced from the apply result. A parent showing a different proposal
  // gives the card a new key (the proposal id).
  const shown = s.proposal
  useEffect(() => {
    if (s.phase !== 'applied') return
    const t = setTimeout(() => dispatch({ type: 'expire' }), UNDO_MS)
    return () => clearTimeout(t)
  }, [s.phase])
  const left = useUndoSeconds(s.phase === 'applied')

  const apply = async () => {
    if (s.phase !== 'open') return
    tick()
    dispatch({ type: 'apply' })
    try {
      const r = await onApply(shown)
      if (!live.current) return
      if (r.ok) dispatch({ type: 'applied' })
      else if (r.fresh) dispatch({ type: 'stale', fresh: r.fresh })
      else dispatch({ type: 'failed', reason: r.reason })
    } catch {
      if (live.current) dispatch({ type: 'failed', reason: 'That change could not be applied. Nothing was changed.' })
    }
  }

  // the slab outside the card asked for Apply
  const lastTick = useRef(applyTick ?? 0)
  useEffect(() => {
    if (!applyTick || applyTick === lastTick.current) return
    lastTick.current = applyTick
    void apply()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyTick])

  const undo = async () => {
    if (!onUndo || s.phase !== 'applied') return
    dispatch({ type: 'undo' })
    let ok = false
    try {
      ok = await onUndo(shown)
    } catch {
      ok = false
    }
    if (live.current) dispatch({ type: ok ? 'undone' : 'undo_failed' })
  }

  const status = cardStatus(s.phase)
  const quiet = s.phase === 'settled' || s.phase === 'declined' || s.phase === 'undone'
  const buttons = s.phase === 'open' || s.phase === 'applying'
  const underway = s.phase === 'applied' || s.phase === 'undoing'

  if (!hasPreview(shown)) {
    return (
      <View
        accessibilityLabel={`Proposed change. ${shown.summary}`}
        style={{ backgroundColor: palette.raise, borderWidth: 1, borderColor: palette.hair2, padding: 16, gap: 14 }}
      >
        <Label>{status ? `Proposed change · ${status}` : 'Proposed change'}</Label>
        {s.stale ? (
          <Body size="secondary" tone="ink2">
            {STALE_NOTICE}
          </Body>
        ) : null}
        <Body tone={quiet ? 'ink2' : 'flock'}>{shown.summary}</Body>
        {s.phase !== 'declined' && s.phase !== 'undone' ? (
          <>
            <Lines title="Now" lines={shown.before} tone="ink2" />
            <Lines title="After" lines={shown.after} tone="ink" />
          </>
        ) : null}
        {s.error ? (
          <Body size="secondary" tone="warn">
            {s.error}
          </Body>
        ) : null}

        {buttons ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pill label="Not now" height={44} onPress={() => (s.phase === 'open' ? (dispatch({ type: 'decline' }), onDecline(shown)) : undefined)} />
            <Pill label={s.phase === 'applying' ? 'Applying' : 'Apply'} height={44} inverted onPress={() => void apply()} />
          </View>
        ) : null}

        {underway ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
            <Body tone="ink">Applied</Body>
            {onUndo ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Undo this change"
                disabled={s.phase === 'undoing'}
                onPress={() => void undo()}
                hitSlop={8}
                style={{ minHeight: 44, minWidth: 64, alignItems: 'flex-end', justifyContent: 'center' }}
              >
                <Label tone="ink">{s.phase === 'undoing' ? 'Undoing' : 'Undo'}</Label>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {s.phase === 'undone' ? (
          <Body size="secondary" tone="ink2">
            Undone. Your plan is as it was.
          </Body>
        ) : null}
      </View>
    )
  }

  // ---- the Goosie card
  const kind = applyKind(shown)
  const showDetail = s.phase !== 'declined' && s.phase !== 'undone'
  const hasLists = !!(shown.rows?.length || shown.week?.length)
  const title = shown.title
  return (
    <View style={{ gap: 12 }}>
      <View
        accessibilityLabel={`${shown.label ?? 'Proposed change'}. ${title ?? ''}. ${shown.summary}`}
        style={{ backgroundColor: palette.raise, borderWidth: 1, borderColor: palette.hair2 }}
      >
        <View style={{ paddingHorizontal: 16, paddingTop: 15, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Label>{shown.label ? cardLabel(shown.label, s.phase) : status ? `Proposed change · ${status}` : 'Proposed change'}</Label>
          {shown.scope !== 'program' ? <Label tone="ink2">Repr</Label> : null}
        </View>
        {title ? (
          <Text
            accessibilityRole="header"
            style={{ fontFamily: fontFamily.numSemiBold, fontSize: 38, lineHeight: 42, color: palette.ink, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, includeFontPadding: false }}
          >
            {title}
          </Text>
        ) : (
          <View style={{ height: 12 }} />
        )}
        {s.stale ? (
          <Body size="secondary" tone="ink2" style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
            {STALE_NOTICE}
          </Body>
        ) : null}

        {showDetail && shown.week?.length ? <WeekDots proposal={shown} /> : null}
        {showDetail && shown.week?.length ? <WeekRows proposal={shown} /> : null}
        {showDetail && shown.rows?.map((r, i) => <SessionRow key={`${i}${r.name}`} row={r} />)}
        {showDetail && !hasLists ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 12 }}>
            <Lines title="Now" lines={shown.before} tone="ink2" />
            <Lines title="After" lines={shown.after} tone="ink" />
          </View>
        ) : null}

        <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 10, borderTopWidth: 1, borderTopColor: palette.hair2 }}>
          <Body tone={quiet ? 'ink2' : 'flock'}>{shown.summary}</Body>
          {shown.warning && showDetail ? <Body size="secondary" tone="warn">{shown.warning}</Body> : null}
          {s.error ? <Body size="secondary" tone="warn">{s.error}</Body> : null}
        </View>

        {buttons ? (
          <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingBottom: 16 }}>
            {kind !== 'ok' ? (
              <View style={{ flex: 1 }}>
                {onChange ? (
                  <Pill label="Change something" height={44} onPress={s.phase === 'open' ? onChange : undefined} style={{ alignSelf: 'stretch' }} />
                ) : (
                  <Pill
                    label="Not now"
                    height={44}
                    onPress={() => (s.phase === 'open' ? (dispatch({ type: 'decline' }), onDecline(shown)) : undefined)}
                    style={{ alignSelf: 'stretch' }}
                  />
                )}
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              <Pill label={applyLabel(kind, s.phase === 'applying')} height={44} inverted onPress={() => void apply()} style={{ alignSelf: 'stretch' }} />
            </View>
          </View>
        ) : null}

        {underway ? (
          <View style={{ borderTopWidth: 1, borderTopColor: palette.hair }}>
            <DrainLine seconds={left} total={Math.ceil(UNDO_MS / 1000)} color={flockOrange} />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: 16 }}>
              <Label tone="ink">Applied</Label>
              {onUndo ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Undo this change"
                  disabled={s.phase === 'undoing'}
                  onPress={() => void undo()}
                  hitSlop={8}
                  style={{ minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' }}
                >
                  <Label tone="ink2">{s.phase === 'undoing' ? 'Undoing' : `Undo ${left} s`}</Label>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {s.phase === 'settled' ? (
          <View style={{ borderTopWidth: 1, borderTopColor: palette.hair, minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 }}>
            <Label tone="ink2">Applied</Label>
          </View>
        ) : null}

        {s.phase === 'undone' ? (
          <Body size="secondary" tone="ink2" style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
            Undone. Your plan is as it was.
          </Body>
        ) : null}
      </View>
      {shown.note && showDetail ? <Body size="secondary" tone="ink2">{shown.note}</Body> : null}
    </View>
  )
}

export type { CardPhase }
