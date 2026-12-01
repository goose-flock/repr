// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The check-in line under the check-in cells on Finish. The question and the chips are local
 * templates: free, offline, no model call. A chip is the person's own tap and applies at once. When Goosie is available a
 * small "Tell Goosie…" field sits under the chips; a typed reply runs one Goosie turn (useCheckinTurn).
 */
import { useEffect, useRef, useState } from 'react'
import { TextInput, View } from 'react-native'
import { Body, Mark, Pill, fontFamily, useTheme } from '@/ui'
import { ProposalCard } from '@/features/coach/ProposalCard'
import { useCoach } from '@/features/coach/useCoach'
import { CHECKIN_CHIPS, causeOf, checkinQuestion, type CheckinChip, type CheckinTarget } from './checkinLine'
import { useCheckinTurn } from './useCheckinTurn'

/** Give it `key={checkinKey(target)}`: a different "Too hard" tap is a new question. */
export function CheckinLine({ sessionId, target, units }: { sessionId: string; target: CheckinTarget; units: 'kg' | 'lb' }) {
  const { palette } = useTheme()
  const coach = useCoach()
  const turn = useCheckinTurn(sessionId, target, units)
  const [chosen, setChosen] = useState<CheckinChip | null>(null)
  const [sentences, setSentences] = useState<string[]>([])
  const [hidden, setHidden] = useState(false)
  const [text, setText] = useState('')

  // one tap records one cause: a second tap while the first is writing (or after it) does nothing
  const picked = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  if (hidden) return null

  async function pick(chip: CheckinChip) {
    if (picked.current) return
    if (chip === 'skip') {
      setHidden(true)
      return
    }
    picked.current = true
    setChosen(chip)
    try {
      const r = await coach.recordCheckin({ sessionId, moveId: target.moveId, cause: causeOf(chip)! })
      if (alive.current) setSentences(r.sentences)
    } catch {
      if (alive.current) setSentences([])
    }
  }

  const submit = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    turn.send(t)
  }

  return (
    <View style={{ marginTop: 20, flexDirection: 'row', gap: 14 }}>
      <View style={{ paddingTop: 2 }}>
        <Mark size={22} />
      </View>
      <View style={{ flex: 1, gap: 14 }}>
        <Body>{checkinQuestion(target)}</Body>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {CHECKIN_CHIPS.map((c) => (
            <Pill
              key={c.value}
              label={c.label}
              height={44}
              inverted={chosen === c.value}
              onPress={() => void pick(c.value)}
              style={chosen && chosen !== c.value ? { opacity: 0.4 } : undefined}
            />
          ))}
        </View>
        {sentences.map((s) => (
          <Body key={s} size="secondary" tone="flock">
            {s}
          </Body>
        ))}

        {turn.available ? (
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={submit}
            returnKeyType="send"
            editable={!turn.busy}
            placeholder="Tell Goosie…"
            placeholderTextColor={palette.ink3}
            accessibilityLabel="Tell Goosie why"
            style={{
              minHeight: 44,
              borderBottomWidth: 1,
              borderBottomColor: palette.hair,
              color: palette.ink,
              fontFamily: fontFamily.wordRegular,
              fontSize: 17,
            }}
          />
        ) : null}
        {turn.busy ? (
          <Body size="secondary" tone="ink3" accessibilityLiveRegion="polite">
            Goosie is reading…
          </Body>
        ) : null}
        {turn.reply ? (
          <Body size="secondary" tone="ink2">
            {turn.reply}
          </Body>
        ) : null}
        {turn.card ? <ProposalCard key={turn.card.id} proposal={turn.card} onApply={turn.apply} onDecline={turn.decline} /> : null}
        {turn.problem ? (
          <Body size="secondary" tone="ink3">
            {turn.problem}
          </Body>
        ) : null}
      </View>
    </View>
  )
}
