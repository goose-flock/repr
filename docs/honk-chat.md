# Goosie in Repr, the phone side

Code: `src/honk/` (pure TypeScript,
tested), `src/features/honk/` (screens), `src/features/coach/ProposalCard.tsx` (the card), `src/auth/instance.ts` and `useAuth.ts`
(sign-in), routes `src/app/signin.tsx`, `src/app/coach/ask.tsx`, `src/app/coach/consent.tsx`.

Goosie is the chat that used to be "Ask coach". The ids did not move (`/coach/ask`, `AskCoachEntry`, `coach-chat.json`,
`honk-log.json`, `ASK_COACH_ENABLED`, stored data and routes keep the old ids); every word the person reads says Goosie. The chat is the only part of Repr that
costs money. It needs sign-in, consent and a Honk plan. Everything the coach engine does on its own (setup with taps, Today,
alternatives, adapt) never touches this code.

## How a message goes

```
entry (composer bar, Something else, session menu, Finish, program, You, setup) -> /coach/ask?from=...&focus=1
  the gate: signed in? consent v2? else /signin or /coach/consent, then back
send -> runTurn (src/honk/turn.ts), at most 4 model calls per message
          system(): buildGoosiePrompt(loadPromptInput(...))  -> "READ n MEMORIES" row when memories went in
          assertConsent -> log the exact body (with its time) -> transport.stream (POST agents.gooseapps.eu/repr/coach/turn, SSE)
          tool calls run on the phone (src/honk/tools.ts); each one ends with its done line ("READ YOUR PLAN")
          the usage event of the reply goes to that request's log entry (tokens)
        -> a Choices line becomes chips; numbers with a unit that nobody gave are replaced with a dash
        -> thread saved (coach-chat.json, thread v2, last 50 messages, phone only)
```

## The rows of the chat (no bubbles)

| Row (`ChatItem.kind`) | Made by | Drawn by |
| --- | --- | --- |
| `user` | the person's send | "YOU", indented, ink 2 |
| `coach` | the reply of one round; `choices` from its `Choices:` line | Goosie's words; engine sentences quoted in flock orange |
| `activity` | a finished tool (`ToolRun.done`) or the memories line | `ActivityRow`: quiet dot, caps; the running tool shows the pulsing orange dot |
| `memory` | `remember` (`MemoryOut`) | `MemoryCard`: "Remembered · Undo 5 s" for a saved one, Keep card (REMEMBER, Edit, Keep) for an inferred one |
| `proposal` | a card-making tool | `ProposalCard` |

Chips (`ChoiceChips`) show under the newest reply only while it is the last row and nothing runs. A tap sends the chip as a message flagged `fromChip` (phone side only): it grounds no number and is never an explicit "remember".
A chip with a number the person never typed is dropped, except time and day counts ("45 min").

## The proposal card

`ProposalCard` has two looks. A proposal with a preview (`label`, `title`, `rows`, `week`) is the Goosie card; a bare one keeps
the plain look. The Goosie card: label row ("TODAY · PROPOSED", then APPLIED, NOT NOW, UNDONE), title in condensed figures, the week
strip and day rows when `week` is set (Repr days in the app's gold, Runr days in Air, rest a dash, "IN RUNR"), numbered session
rows (egg, name, orange `note`, sets and reps, load; a gold egg when `pr`), the orange engine sentence (`summary`), the `warning`
line and the button "Apply anyway", one "OK" pill for `confirmOnly`, "Applied · Undo n s" with a draining line, then a quiet
"Applied". A program proposal's left button is "Change something" (keeps the card open and focuses the composer); the `note`
("Your lifts are a starting guess...") sits under the card. The life of the card is `proposalCard.state.ts`, a pure reducer with
the preview helpers (`parseFigure`, `weekStrip`, `weekRows`, `cardLabel`, `applyKind`, `startsToday`).

After Apply on a proposal for today (draft, swap, today constraints) the chat writes "It's on Today." and the footer slab
"Start · <title>"; it starts the session with `coach.startSession(today.day.plan)` (the same call as Today's slab) and opens
`/session/<id>`. In setup mode an open program card gets the slab "Apply program" ("Applies to Repr and Runr" when the preview has
Runr days); it applies through the card (`applyTick`), then the slab turns into "Open Today".

## Memory rows

An explicit "remember X" is saved by the tool before the card shows (code decides, not the model). `undoMemory` soft-deletes it within
`UNDO_MS` and purges after the window. A Keep card stores nothing until Keep (`keepMemory`, with the edited sentence when Edit was
used); "Not now" while editing dismisses it. Every outcome leaves a bracketed note for the model on the next message
(`[Memory kept: "..."]`), which the tools do not count as the person's words (`userTextsOf` skips them).

## Setup by talking (`from=setup`)

The chat opens in setup mode: a fresh thread (the old chat is not reused), Goosie's first question is local and free ("What are
you training for?" with four chips; `SETUP_OPENER`), and a note tells the model that question was asked. `SetupHeader` shows
"SET UP · n OF 5" and five segments; n is the count of the person's messages, at least 1 and at most 4 until a program card
appears, then 5 (`setupProgress.ts`). The composer hint follows the question ("e.g. bench 80 for 5" for the lifts). "Set up with
taps instead" opens `/coach/setup` at any point, and is also offered when the plan or allowance error blocks the chat.

## Files

| File | What |
| --- | --- |
| `types.ts` | wire types, `ChatItem`, `Thread` (v2) |
| `sse.ts` | pure SSE parser, any chunking, CRLF |
| `transport.ts`, `errors.ts` | `CoachTransport` (one implementation, goose-agents), HTTP and stream failures mapped to the errors in docs/api.md, in Goosie's words |
| `turn.ts`, `items.ts` | the loop (context, events, usage, chips) and the rows it produces |
| `choices.ts` | `parseChoices`, `hideChoicesTail` (while streaming), `maskChoices` |
| `thread.ts` | the thread file; v1 keeps its rows and loses its wire |
| `log.ts` | "What Goosie saw": the last 20 request bodies, `setUsage` adds the token counts of the reply |
| `tools.ts`, `prompt.ts`, `mask.ts`, `quote.ts`, `pain.ts` | the twelve tools, the prompt, masking, quoting, pain words |
| `consent.ts`, `plan.ts` | consent record and plan check |

## Guardrails, where they live

- No tool takes a prescription except the three grounded fields; `userTexts` for that check is filled by `turn.ts` from the
  person's own messages in the window sent to the model.
- The model never applies anything. A proposal tool returns the card data; the card's Apply calls `coach.apply`. The next message
  starts with `[Proposal p_1 applied]` or `declined`.
- Consent is checked before every request, not only before the first one, so withdrawing in You stops the next call.
- Nothing is logged off the phone except the request itself. The token is a header and never in the body that "What Goosie saw"
  stores. The token counts come from the `usage` event the route already streams.
- Pain words in the composer show "Spare my ... today" and "Go easy on it for 2 weeks" with an area picker. Both propose and apply
  locally; the message is still sent.
- `src/goosie/__tests__/copy.test.ts` bans "allergy-safe", "diagnos", "rehab", "treatment" and "physiotherapy exercise" in the app
  source and the built prompt, and "Ask coach" and "What Honk saw" in any string.
