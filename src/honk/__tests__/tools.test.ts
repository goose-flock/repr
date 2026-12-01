// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { POOL_BY_ID } from '../../coach'
import type { ChangeRequest } from '../../coach/m2'
import type { Memory, MemoryStore } from '../../goosie/contracts'
import { EXPLICIT_REMEMBER, TOOL_NAMES, TOOL_RESULT_MAX, byteLength, fitJson, groundedUserNumber, runTool, toolDefs, toolLabel, typedNumbers, type ToolContext } from '../tools'
import { fakeCoach, proposal } from './fakes'

/** A memory store that keeps what it is given, so the remember tool can be seen to write (or not). */
function memStore(seed: Memory[] = []): MemoryStore & { items: Memory[] } {
  const items = [...seed]
  let n = 0
  return {
    items,
    async current(today) { return items.filter((m) => !m.endsOn || m.endsOn >= today).sort((a, b) => b.createdAt - a.createdAt) },
    async all() { return items },
    async add(d, source, now) { const m: Memory = { id: `m${++n}`, ...d, source, createdAt: now, updatedAt: now }; items.push(m); return m },
    async update() { return null },
    async remove() {},
    async restore() {},
    async forgetAll() { return [] },
    async restoreAll() {},
    async purge() {},
    async count() { return items.length },
  }
}

function ctx(over: Parameters<typeof fakeCoach>[0] = {}, c: Partial<ToolContext> = {}): ToolContext & { coach: ReturnType<typeof fakeCoach>; memory: ReturnType<typeof memStore> } {
  const coach = fakeCoach(over)
  return { coach, proposals: [], memory: memStore(), userTexts: [], memoryCards: 0, now: 1000, today: '2026-11-21', mode: 'chat', units: 'kg', ...c } as never
}

const run = async (c: ToolContext, name: string, input: unknown) => {
  const r = await runTool(c, name, input)
  return { ...r, json: JSON.parse(r.content) as Record<string, unknown> }
}

describe('tool definitions', () => {
  const defs = toolDefs()

  it('are the twelve tools, which fill the route\'s cap exactly', () => {
    expect([...TOOL_NAMES].sort()).toEqual(
      ['adjust_week', 'draft_session', 'explain', 'get_history', 'get_program', 'get_today', 'plan_program', 'record_checkin', 'remember', 'set_limit', 'swap_exercise', 'swap_options'].sort(),
    )
    expect(defs).toHaveLength(12)
    expect(TOOL_NAMES).not.toContain('regenerate_session')
    expect(TOOL_NAMES).not.toContain('get_history_summary')
  })

  it('are strict: every object schema is closed, names match the route, schemas and descriptions fit', () => {
    const closed = (s: unknown): void => {
      if (!s || typeof s !== 'object') return
      const o = s as Record<string, unknown>
      if (o.type === 'object') expect(o.additionalProperties, JSON.stringify(o)).toBe(false)
      Object.values(o).forEach(closed)
    }
    for (const d of defs) {
      expect(d.name).toMatch(/^[a-z_]{1,40}$/)
      expect(d.description.length, d.name).toBeLessThanOrEqual(1000)
      expect((d.input_schema as { type: string }).type).toBe('object')
      expect(d.input_schema).not.toHaveProperty('$schema')
      expect(byteLength(JSON.stringify(d.input_schema)), d.name).toBeLessThanOrEqual(4096)
      closed(d.input_schema)
    }
  })

  it('carry a prescription number only in the three allowed places', () => {
    const found: string[] = []
    const banned = new Set(['sets', 'reps', 'load', 'loadKg', 'weight', 'weightKg', 'rest', 'restSec', 'rir', 'dumbbellMaxKg'])
    const never = new Set(['name', 'exerciseName', 'exercises', 'plan', 'prescription', 'items'])
    const walk = (s: unknown, path: string[]): void => {
      if (!s || typeof s !== 'object') return
      const o = s as Record<string, unknown>
      if (o.properties && typeof o.properties === 'object') {
        for (const [k, v] of Object.entries(o.properties)) {
          expect(never.has(k), k).toBe(false)
          if (banned.has(k)) found.push([...path, k].join('.'))
          walk(v, [...path, k])
        }
      }
      if (o.items) walk(o.items, path)
      for (const key of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(o[key])) (o[key] as unknown[]).forEach((x) => walk(x, path))
    }
    for (const d of defs) walk(d.input_schema, [d.name])
    expect(found.sort()).toEqual([
      'adjust_week.away.dumbbellMaxKg', 'draft_session.moves.load', 'draft_session.moves.reps', 'draft_session.moves.sets', 'plan_program.anchors.load', 'plan_program.anchors.reps',
    ])
  })

  it('name exercises by id only, with no enum of ids that would bloat the schema', () => {
    const swap = defs.find((d) => d.name === 'swap_exercise')!
    expect(Object.keys((swap.input_schema as { properties: object }).properties).sort()).toEqual(['area', 'because', 'moveId', 'scope', 'toMoveId'])
    expect(JSON.stringify(defs)).not.toContain('"bench-press"')
  })

  it('have a label for every tool', () => {
    for (const n of TOOL_NAMES) expect(toolLabel(n).length).toBeGreaterThan(3)
    expect(toolLabel('nope')).toBe('Working on it')
  })
})

describe('number grounding', () => {
  it('reads the numbers a person typed', () => {
    expect(typedNumbers(['5 x 5 at 92,5 kg', 'twice a week'])).toEqual([
      { value: 5, unit: 'kg' }, { value: 5, unit: 'kg' }, { value: 92.5, unit: 'kg' },
    ])
  })

  it('and the unit written next to each, else the person\'s own setting', () => {
    expect(typedNumbers(['bench 135 lb for 5, squat 100kg, deadlift 200'], 'lb')).toEqual([
      { value: 135, unit: 'lb' }, { value: 5, unit: 'lb' }, { value: 100, unit: 'kg' }, { value: 200, unit: 'lb' },
    ])
    expect(typedNumbers(['bench 60 pounds, 80 kilos'], 'kg')).toEqual([{ value: 60, unit: 'lb' }, { value: 80, unit: 'kg' }])
  })

  it('a typed number is grounded only in its own unit: a model that changes the unit does not ground it', () => {
    // an lb person types "bench 135 for 5"; 135 sent as kg is a 135 kg benchmark nobody typed
    expect(groundedUserNumber(135, ['bench 135 for 5'], 'kg', 'lb')).toBe(false)
    expect(groundedUserNumber(135, ['bench 135 for 5'], 'lb', 'lb')).toBe(true)
    // a kg person types "100"; a made-up 45 lb (20 kg) is not anything they typed, and 100 as lb is not 100 kg
    expect(groundedUserNumber(45, ['squat 100'], 'lb', 'kg')).toBe(false)
    expect(groundedUserNumber(100, ['squat 100'], 'lb', 'kg')).toBe(false)
    expect(groundedUserNumber(100, ['squat 100'], 'kg', 'kg')).toBe(true)
    // the conversion needs a number typed in the other unit
    expect(groundedUserNumber(220, ['squat 100 kg'], 'lb', 'lb')).toBe(true)
    expect(groundedUserNumber(100, ['squat 220'], 'kg', 'lb')).toBe(true)
    expect(groundedUserNumber(100, ['squat 220'], 'kg', 'kg')).toBe(false)
    // reps and sets carry no unit
    expect(groundedUserNumber(5, ['bench 135 for 5'], undefined, 'lb')).toBe(true)
  })

  it('a value is grounded when it is a typed number', () => {
    expect(groundedUserNumber(140, ['5 x 5 at 140 on squat'])).toBe(true)
    expect(groundedUserNumber(5, ['5 x 5 at 140 on squat'])).toBe(true)
    expect(groundedUserNumber(145, ['5 x 5 at 140 on squat'])).toBe(false)
    expect(groundedUserNumber(8, [])).toBe(false)
  })

  it('or its other-unit conversion, rounded to the plate grid, when the model gave it in a unit', () => {
    expect(groundedUserNumber(220, ['I squat 100 kg'], 'lb')).toBe(true)
    expect(groundedUserNumber(102.5, ['I squat 225 lb'], 'kg')).toBe(true)
    expect(groundedUserNumber(220, ['I squat 100 kg'])).toBe(false)
    expect(groundedUserNumber(250, ['I squat 100 kg'], 'lb')).toBe(false)
  })

  it('the explicit-remember words', () => {
    for (const t of ['remember I am vegetarian', "don't forget my shoulder", 'dont forget', 'keep in mind it is a hotel', 'note that I travel']) expect(EXPLICIT_REMEMBER.test(t), t).toBe(true)
    for (const t of ['I am vegetarian', 'what do you remembered about me']) expect(EXPLICIT_REMEMBER.test(t), t).toBe(false)
  })

  it('only the imperative counts: "I can\'t remember my max" does not save anything (N5)', () => {
    for (const t of ['Please remember that I travel', 'Remember: no overhead work', 'ok. remember this, I am vegan', 'Hey, remember I train at 6', 'can you remember my shoulder', 'and keep in mind the hotel gym', 'Yes, remember that']) expect(EXPLICIT_REMEMBER.test(t), t).toBe(true)
    for (const t of ["I can't remember my max", 'I do not remember what I lifted', "I don't forget leg day", 'I never remember to stretch', 'do you remember my squat?', 'I keep it in mind']) expect(EXPLICIT_REMEMBER.test(t), t).toBe(false)
  })
})

describe('read tools', () => {
  it('get_today returns names, the engine sentence, the session id and the PR flag, without loads', async () => {
    const base = await fakeCoach().today()
    const r = await run(ctx({ today: async () => ({ ...base, sessionId: 's9', prMoves: ['ring-dip'] }) }), 'get_today', {})
    expect(r.isError).toBe(false)
    expect(r.done).toBe('READ TODAY')
    expect(r.json.title).toBe('Ring dip day')
    expect(r.json.sessionId).toBe('s9')
    expect(r.json.why).toMatch(/^Week 2 of 4/)
    const items = r.json.items as { moveId: string; sets: number; pr?: boolean }[]
    expect(items[0]).toMatchObject({ moveId: 'ring-dip', name: POOL_BY_ID.get('ring-dip')!.name, sets: 4, reps: [5, 8], pr: true })
    expect(items[1]!.pr).toBeUndefined()
    expect(r.content).not.toMatch(/loadKg|restSec/)
  })

  it('refuses extra fields instead of ignoring them', async () => {
    const r = await run(ctx(), 'get_today', { sets: 5 })
    expect(r.isError).toBe(true)
    expect(String(r.json.error)).toMatch(/Invalid input/)
    expect(r.done).toBeUndefined()
  })

  it('rejects an exercise id the pool does not know', async () => {
    const c = ctx()
    const r = await run(c, 'swap_options', { moveId: 'totally-made-up' })
    expect(r.isError).toBe(true)
    expect(c.coach.swapOptions).not.toHaveBeenCalled()
  })

  it('swap_options passes the area and says how many it found', async () => {
    const c = ctx()
    const r = await run(c, 'swap_options', { moveId: 'ring-dip', because: 'pain', area: 'shoulder' })
    expect(c.coach.swapOptions).toHaveBeenCalledWith('ring-dip', { because: 'pain', area: 'shoulder' })
    expect(r.done).toBe('FOUND 2 SWAPS')
  })

  it('get_history is the renamed summary and its done line says weeks and sessions', async () => {
    const r = await run(ctx(), 'get_history', { weeks: 4 })
    expect(r.done).toBe('READ 4 WEEKS · 7 SESSIONS')
    expect((await run(ctx(), 'get_history', { weeks: 9 })).isError).toBe(true)
  })

  it('explain about a move needs a move', async () => {
    const r = await run(ctx(), 'explain', { about: 'move' })
    expect(r.isError).toBe(true)
    expect(r.json.rejected).toBeTruthy()
  })

  it('an unknown tool is an error result, not a throw', async () => {
    expect((await run(ctx(), 'delete_everything', {})).isError).toBe(true)
    expect((await run(ctx(), 'regenerate_session', { minutes: 25 })).isError).toBe(true)
  })

  it('a throwing coach becomes an is_error result', async () => {
    const r = await run(ctx({ today: async () => { throw new Error('coach.today is not built yet') } }), 'get_today', {})
    expect(r.isError).toBe(true)
    expect(String(r.json.error)).toMatch(/not built/)
  })

  it('caps results at 4 KB by dropping list entries and says so', async () => {
    const big = { weeks: 4, sessionsDone: 1, sessionsPlanned: 1, runsDone: 0, moves: [], checkIns: Array.from({ length: 200 }, (_, i) => ({ at: i, scope: 'session', text: `Check-in number ${i} with some words in it` })), changes: ['One.'] }
    const r = await run(ctx({ historySummary: async () => big }), 'get_history', { weeks: 4 })
    expect(r.content.length).toBeLessThanOrEqual(TOOL_RESULT_MAX)
    expect(r.json.truncated).toBe(true)
    expect(r.json.changes).toEqual(['One.'])
  })

  it('fitJson counts UTF-8 bytes, like the route, not characters (S4)', () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ text: `Schulter – Übung ${i} ✓✓✓` }))
    const out = fitJson({ memories: rows }, 4096)
    expect(byteLength(out)).toBeLessThanOrEqual(4096)
    expect(JSON.parse(out).truncated).toBe(true)
    // a result that is short in characters but long in bytes is cut
    const wide = { items: Array.from({ length: 60 }, () => '✓'.repeat(40)) }
    expect(JSON.stringify(wide).length).toBeLessThanOrEqual(4096)
    expect(byteLength(JSON.stringify(wide))).toBeGreaterThan(4096)
    expect(byteLength(fitJson(wide))).toBeLessThanOrEqual(4096)
  })

  it('fitJson leaves small values alone', () => {
    expect(fitJson({ a: [1, 2, 3] })).toBe('{"a":[1,2,3]}')
  })
})

describe('draft_session', () => {
  it('without moves it asks the coach to rework today, and writes nothing', async () => {
    const c = ctx()
    const r = await run(c, 'draft_session', { focus: 'upper', minutes: 25, without: ['rings'] })
    expect(r.isError).toBe(false)
    expect(r.done).toBe('DRAFTING · ENGINE SETS THE NUMBERS')
    expect(r.json).toMatchObject({ proposalId: 'p_1', summary: expect.any(String) })
    expect(r.proposal?.id).toBe('p_1')
    expect(c.coach.proposed[0]).toEqual({ kind: 'draft', focus: 'upper', minutes: 25, constraints: [{ kind: 'without', equipment: ['rings'] }] })
    expect(c.coach.apply).not.toHaveBeenCalled()
  })

  it('with moves it passes ids and roles, and no number of its own', async () => {
    const c = ctx()
    const r = await run(c, 'draft_session', { focus: 'upper', minutes: 50, moves: [{ moveId: 'bench-press', role: 'main' }, { moveId: 'pull-up', role: 'accessory' }] })
    expect(r.isError).toBe(false)
    expect(c.coach.proposed[0]).toEqual({ kind: 'draft', focus: 'upper', minutes: 50, moves: [{ moveId: 'bench-press', role: 'main' }, { moveId: 'pull-up', role: 'accessory' }] })
  })

  it('numbers the person typed go through; lb is converted to kg first', async () => {
    const c = ctx({}, { userTexts: ['squat 5 x 5 at 225 lb today'] })
    await run(c, 'draft_session', { focus: 'lower', minutes: 45, moves: [{ moveId: 'back-squat', role: 'main', sets: 5, reps: 5, load: 225, unit: 'lb' }] })
    const req = c.coach.proposed[0] as Extract<ChangeRequest, { kind: 'draft' }>
    expect(req.moves![0]!.user).toEqual({ sets: 5, reps: 5, loadKg: 102.06 })
    const kg = ctx({}, { userTexts: ['squat 100 kg'] })
    await run(kg, 'draft_session', { focus: 'lower', minutes: 45, moves: [{ moveId: 'back-squat', role: 'main', load: 220, unit: 'lb' }] })
    expect((kg.coach.proposed[0] as Extract<ChangeRequest, { kind: 'draft' }>).moves![0]!.user).toEqual({ loadKg: 99.79 })
  })

  it('a number the person did not type is refused before the engine hears of it', async () => {
    for (const bad of [{ sets: 4 }, { reps: 8 }, { load: 140 }]) {
      const c = ctx({}, { userTexts: ['squat 100 kg, 5 reps'] })
      const r = await run(c, 'draft_session', { focus: 'lower', minutes: 45, moves: [{ moveId: 'back-squat', role: 'main', ...bad }] })
      expect(r.isError, JSON.stringify(bad)).toBe(true)
      expect(r.json.rejected).toBe('Use only numbers the person typed.')
      expect(c.coach.propose).not.toHaveBeenCalled()
    }
  })

  it('a typed number keeps its unit: the model cannot change kg to lb or back', async () => {
    const mv = (load: number, unit: 'kg' | 'lb') => ({ focus: 'upper', minutes: 45, moves: [{ moveId: 'bench-press', role: 'main', sets: 5, load, unit }] })
    // an lb person typed "bench 135 for 5"
    const lb = ctx({}, { userTexts: ['bench 135 for 5'], units: 'lb' })
    expect((await run(lb, 'draft_session', mv(135, 'kg'))).json.rejected).toBe('Use only numbers the person typed.')
    expect(lb.coach.propose).not.toHaveBeenCalled()
    expect((await run(lb, 'draft_session', mv(135, 'lb'))).isError).toBe(false)
    expect((lb.coach.proposed[0] as Extract<ChangeRequest, { kind: 'draft' }>).moves![0]!.user).toEqual({ sets: 5, loadKg: 61.23 })
    // no unit from the model means the person's setting
    const bare = ctx({}, { userTexts: ['bench 135 for 5'], units: 'lb' })
    expect((await run(bare, 'draft_session', { focus: 'upper', minutes: 45, moves: [{ moveId: 'bench-press', role: 'main', sets: 5, load: 135 }] })).isError).toBe(false)
    // a kg person typed "100"; an invented 45 lb is refused
    const kg = ctx({}, { userTexts: ['bench 100 for 5'], units: 'kg' })
    expect((await run(kg, 'draft_session', mv(45, 'lb'))).isError).toBe(true)
    expect((await run(kg, 'draft_session', mv(100, 'lb'))).isError).toBe(true)
    expect((await run(kg, 'draft_session', mv(100, 'kg'))).isError).toBe(false)
  })

  it('only the person\'s words ground a number, not the assistant\'s', async () => {
    const c = ctx({}, { userTexts: ['Make me a leg day'] })
    const r = await run(c, 'draft_session', { focus: 'legs', minutes: 45, moves: [{ moveId: 'back-squat', role: 'main', sets: 3 }] })
    expect(r.isError).toBe(true)
  })

  it('minutes and days are schedule settings, bounded by the schema, not prescriptions', async () => {
    expect((await run(ctx(), 'draft_session', { focus: 'upper', minutes: 5 })).isError).toBe(true)
    expect((await run(ctx(), 'draft_session', { focus: 'upper', minutes: 45 })).isError).toBe(false)
    expect((await run(ctx(), 'draft_session', { focus: 'arms', minutes: 45 })).isError).toBe(true)
    expect((await run(ctx(), 'draft_session', { focus: 'upper', minutes: 45, moves: [] })).isError).toBe(true)
  })

  it('relays the engine reason when it refuses, and shows the warning and rows it returns', async () => {
    const c = ctx({ propose: async () => ({ ok: false as const, reason: 'Bench press is not usable for you right now. Pick from the usable list.' }) })
    const r = await run(c, 'draft_session', { focus: 'upper', minutes: 40 })
    expect(r.json.rejected).toMatch(/not usable/)
    const warn = ctx({
      propose: async (req: ChangeRequest) => ({
        ok: true as const,
        proposal: { ...proposal('p_7', req), title: 'Upper, 48 min', rows: [{ name: 'Bench press', figure: '5 × 5 · 140 KG' }], warning: 'Above your usual jump; best is 92.5 kg × 5' },
      }),
    })
    const w = await run(warn, 'draft_session', { focus: 'upper', minutes: 50 })
    expect(w.json).toMatchObject({ title: 'Upper, 48 min', rows: ['Bench press: 5 × 5 · 140 KG'], warning: 'Above your usual jump; best is 92.5 kg × 5' })
  })
})

describe('proposal tools', () => {
  it('allows two proposals per message and refuses the third', async () => {
    const c = ctx()
    expect((await run(c, 'draft_session', { focus: 'upper', minutes: 30 })).isError).toBe(false)
    expect((await run(c, 'set_limit', { area: 'knee', severity: 'careful', weeks: 2 })).isError).toBe(false)
    const third = await run(c, 'adjust_week', { deload: true })
    expect(third.isError).toBe(true)
    expect(c.coach.propose).toHaveBeenCalledTimes(2)
  })

  it('swap_exercise only accepts a move that swap_options approved, and passes because and area', async () => {
    const c = ctx()
    const bad = await run(c, 'swap_exercise', { moveId: 'ring-dip', toMoveId: 'handstand-push-up', scope: 'today' })
    expect(bad.isError).toBe(true)
    expect(c.coach.propose).not.toHaveBeenCalled()
    const good = await run(c, 'swap_exercise', { moveId: 'ring-dip', toMoveId: 'bar-dip', scope: 'block', because: 'pain', area: 'shoulder' })
    expect(good.isError).toBe(false)
    expect(good.done).toBe('CHECKED THE SWAP')
    expect(c.coach.proposed[0]).toEqual({ kind: 'swap', moveId: 'ring-dip', toMoveId: 'bar-dip', scope: 'block', because: 'pain', area: 'shoulder' })
    expect(c.coach.swapOptions).toHaveBeenCalledWith('ring-dip', { scope: 'block', because: 'pain', area: 'shoulder' })
  })

  it('adjust_week takes exactly one change and maps each to its request', async () => {
    const c = ctx()
    expect((await run(c, 'adjust_week', {})).isError).toBe(true)
    expect((await run(c, 'adjust_week', { daysPerWeek: 3, minutesPerSession: 30 })).isError).toBe(true)
    const cases: [object, ChangeRequest, string?][] = [
      [{ daysPerWeek: 3 }, { kind: 'schedule', daysPerWeek: 3 }],
      [{ minutesPerSession: 30 }, { kind: 'schedule', minutesPerSession: 30 }],
      [{ preferredDays: [0, 2, 4] }, { kind: 'schedule', preferredDays: [0, 2, 4] }],
      [{ moveDay: { from: 5, to: 6 } }, { kind: 'move_day', from: 5, to: 6 }],
      [{ skipDay: 3 }, { kind: 'skip_day', weekday: 3 }],
      [{ deload: true }, { kind: 'deload_week' }],
      [{ retypeDay: { weekday: 2, focus: 'upper' } }, { kind: 'retype_day', weekday: 2, focus: 'upper' }],
      [{ away: { from: '2026-11-23', to: '2026-11-29', equipment: ['dumbbells', 'bench'] } }, { kind: 'away', from: '2026-11-23', to: '2026-11-29', equipment: ['dumbbells', 'bench'] }],
    ]
    for (const [input, want] of cases) {
      const cc = ctx()
      expect((await run(cc, 'adjust_week', input)).isError, JSON.stringify(input)).toBe(false)
      expect(cc.coach.proposed[0]).toEqual(want)
    }
    expect((await run(ctx(), 'adjust_week', { moveDay: { from: 7, to: 1 } })).isError).toBe(true)
    expect((await run(ctx(), 'adjust_week', { retypeDay: { weekday: 2, focus: 'core' } })).isError).toBe(true)
    expect((await run(ctx(), 'adjust_week', { away: { from: 'monday', to: '2026-11-29', equipment: ['bench'] } })).isError).toBe(true)
  })

  it('away: the dumbbell limit is a prescription number, so the person must have typed it', async () => {
    const away = { from: '2026-11-23', to: '2026-11-29', equipment: ['dumbbells'], dumbbellMaxKg: 20 }
    const no = ctx({}, { userTexts: ['I am away next week, hotel gym'] })
    const r = await run(no, 'adjust_week', { away })
    expect(r.json.rejected).toBe('Use only numbers the person typed.')
    expect(no.coach.propose).not.toHaveBeenCalled()
    const yes = ctx({}, { userTexts: ['hotel gym, dumbbells up to 20 kg'] })
    expect((await run(yes, 'adjust_week', { away })).isError).toBe(false)
    expect(yes.coach.proposed[0]).toMatchObject({ kind: 'away', dumbbellMaxKg: 20 })
    const lb = ctx({}, { userTexts: ['dumbbells up to 45 lb'] })
    expect((await run(lb, 'adjust_week', { away: { ...away, dumbbellMaxKg: 20 } })).isError).toBe(false)
  })

  it('away: dumbbellMaxKg is kg, so a bare number typed by an lb person is not a kg limit', async () => {
    const away = { from: '2026-11-23', to: '2026-11-29', equipment: ['dumbbells'], dumbbellMaxKg: 20 }
    const lbPerson = ctx({}, { userTexts: ['dumbbells up to 20'], units: 'lb' })
    expect((await run(lbPerson, 'adjust_week', { away })).json.rejected).toBe('Use only numbers the person typed.')
    const kgPerson = ctx({}, { userTexts: ['dumbbells up to 20'], units: 'kg' })
    expect((await run(kgPerson, 'adjust_week', { away })).isError).toBe(false)
  })

  it('set_limit maps to a limit request', async () => {
    const c = ctx()
    await run(c, 'set_limit', { area: 'shoulder', severity: 'avoid' })
    expect(c.coach.proposed[0]).toEqual({ kind: 'limit', area: 'shoulder', severity: 'avoid' })
    expect((await run(ctx(), 'set_limit', { area: 'toe', severity: 'avoid' })).isError).toBe(true)
  })

  it('the model cannot make the coach less careful: no clear, no higher level', async () => {
    const c = ctx({ program: async () => ({ goal: { archetype: 'hybrid' }, assessment: { level: 'intermediate' } }) })
    expect((await run(c, 'set_limit', { area: 'knee', severity: 'clear' })).isError).toBe(true)
    expect((await run(c, 'plan_program', { level: 'advanced' })).isError).toBe(true)
    expect((await run(c, 'plan_program', { level: 'beginner' })).isError).toBe(false)
    expect(c.coach.proposed).toHaveLength(1)
  })

  it('plan_program uses the current goal when only the emphasis changes, and needs something to change', async () => {
    const c = ctx({ program: async () => ({ goal: { archetype: 'hybrid' }, assessment: { level: 'intermediate' } }) })
    await run(c, 'plan_program', { emphasis: ['back'], daysPerWeek: 3 })
    expect(c.coach.proposed[0]).toEqual({ kind: 'replan', goal: { archetype: 'hybrid', emphasis: ['back'] }, assessment: { daysPerWeek: 3 } })
    expect((await run(ctx({ program: async () => ({ goal: { archetype: 'hybrid' }, assessment: { level: 'intermediate' } }) }), 'plan_program', {})).isError).toBe(true)
  })

  it('plan_program with no program is the first program and needs the five answers', async () => {
    const none = ctx({ program: async () => null })
    const r = await run(none, 'plan_program', { archetype: 'hybrid', daysPerWeek: 4 })
    expect(r.isError).toBe(true)
    expect(String(r.json.rejected)).toMatch(/level, equipment, minutesPerSession/)
    const full = { archetype: 'hybrid', level: 'intermediate', equipment: ['dumbbells', 'bench'], daysPerWeek: 4, minutesPerSession: 55 }
    const c = ctx({ program: async () => null }, { userTexts: ['bench 80 for 5, I like pull-ups'] })
    const ok = await run(c, 'plan_program', { ...full, favourites: ['pull-up'], avoidMoves: ['chin-up'], anchors: [{ moveId: 'bench-press', reps: 5, load: 80 }] })
    expect(ok.isError).toBe(false)
    expect(c.coach.proposed[0]).toEqual({
      kind: 'replan', goal: { archetype: 'hybrid' },
      assessment: { level: 'intermediate', equipment: ['dumbbells', 'bench'], daysPerWeek: 4, minutesPerSession: 55 },
      favourites: ['pull-up'], avoidMoves: ['chin-up'], anchors: [{ moveId: 'bench-press', reps: 5, loadKg: 80 }],
    })
  })

  it('anchors are prescription numbers: the reps and the load must be typed', async () => {
    const full = { archetype: 'strength', level: 'beginner', equipment: ['barbell'], daysPerWeek: 3, minutesPerSession: 45 }
    const a = ctx({ program: async () => null }, { userTexts: ['I bench 80'] })
    expect((await run(a, 'plan_program', { ...full, anchors: [{ moveId: 'bench-press', reps: 5, load: 80 }] })).json.rejected).toBe('Use only numbers the person typed.')
    const b = ctx({ program: async () => null }, { userTexts: ['I bench 80 for 5'] })
    expect((await run(b, 'plan_program', { ...full, anchors: [{ moveId: 'bench-press', reps: 5, load: 85 }] })).isError).toBe(true)
    expect(a.coach.propose).not.toHaveBeenCalled()
  })

  it('anchors keep the typed unit too', async () => {
    const full = { archetype: 'strength', level: 'beginner', equipment: ['barbell'], daysPerWeek: 3, minutesPerSession: 45 }
    const lb = ctx({ program: async () => null }, { userTexts: ['I bench 135 for 5'], units: 'lb' })
    expect((await run(lb, 'plan_program', { ...full, anchors: [{ moveId: 'bench-press', reps: 5, load: 135, unit: 'kg' }] })).json.rejected).toBe('Use only numbers the person typed.')
    expect((await run(lb, 'plan_program', { ...full, anchors: [{ moveId: 'bench-press', reps: 5, load: 135, unit: 'lb' }] })).isError).toBe(false)
    expect((lb.coach.proposed[0] as { anchors: unknown[] }).anchors).toEqual([{ moveId: 'bench-press', reps: 5, loadKg: 61.23 }])
  })

  it('record_checkin is a card with the cause; it defaults to today\'s session', async () => {
    const base = await fakeCoach().today()
    const c = ctx({ today: async () => ({ ...base, sessionId: 's1' }) })
    const r = await run(c, 'record_checkin', { cause: 'bad_day', moveId: 'ring-dip' })
    expect(r.isError).toBe(false)
    expect(r.done).toBe('NOTED WHY')
    expect(c.coach.proposed[0]).toEqual({ kind: 'checkin', sessionId: 's1', moveId: 'ring-dip', cause: 'bad_day' })
    const none = await run(ctx(), 'record_checkin', { cause: 'sleep' })
    expect(none.isError).toBe(true)
    expect(none.json.rejected).toBe('Say which session.')
    expect((await run(ctx(), 'record_checkin', { cause: 'tired', sessionId: 's1' })).isError).toBe(true)
  })

  it('the proposal helper from the fakes is shaped like the contract', () => {
    expect(proposal('p_9', { kind: 'deload_week' })).toMatchObject({ id: 'p_9', scope: 'today' })
  })
})

describe('remember', () => {
  const save = (over: object = {}) => ({ op: 'save', text: "I'm vegetarian on weekdays", ...over })

  it('the person\'s own "remember" saves at once and the tool says so', async () => {
    const c = ctx({}, { userTexts: ['remember I\'m vegetarian on weekdays'] })
    const r = await run(c, 'remember', save({ kind: 'food' }))
    expect(r.isError).toBe(false)
    expect(r.memory).toMatchObject({ status: 'saved', memory: { text: "I'm vegetarian on weekdays", kind: 'food', source: 'said' } })
    expect(c.memory.items).toHaveLength(1)
    expect(r.done).toBe('KEPT WHAT YOU SAID')
    expect(c.memoryCards).toBe(1)
  })

  it('what the model infers is a suggestion and stores nothing', async () => {
    const c = ctx({}, { userTexts: ['my left shoulder is cranky'] })
    const r = await run(c, 'remember', save({ text: 'Left shoulder, no overhead work', kind: 'body', limitArea: 'shoulder' }))
    expect(r.memory).toMatchObject({ status: 'suggested', draft: { text: 'Left shoulder, no overhead work', kind: 'body', limitArea: 'shoulder' } })
    expect(c.memory.items).toHaveLength(0)
    expect(r.json.suggested).toBe(true)
  })

  it('the model\'s own word "remember" in its text does not make it explicit: only the person\'s latest message does', async () => {
    const c = ctx({}, { userTexts: ['remember to stretch', 'I travel a lot'] })
    const r = await run(c, 'remember', save({ text: 'Remember to stretch' }))
    expect(r.memory?.status).toBe('suggested')
    expect(c.memory.items).toHaveLength(0)
  })

  it('a tapped chip is never an explicit "remember", even with the word in it', async () => {
    const c = ctx({}, { userTexts: ['I eat a lot of fish'], latestFromChip: true })
    const r = await run(c, 'remember', save({ text: 'Eats a lot of fish' }))
    expect(r.json.suggested).toBe(true)
    expect(c.memory.items).toHaveLength(0)
    const typed = ctx({}, { userTexts: ['remember I eat a lot of fish'], latestFromChip: false })
    expect((await run(typed, 'remember', save({ text: 'Eats a lot of fish' }))).json.remembered).toBe(true)
  })

  it('"I can\'t remember my max" does not save at once (N5)', async () => {
    const c = ctx({}, { userTexts: ["I can't remember my max squat"] })
    const r = await run(c, 'remember', save({ text: 'Unsure of max squat' }))
    expect(r.json.suggested).toBe(true)
    expect(c.memory.items).toHaveLength(0)
  })

  it('at most two memory cards per message', async () => {
    const c = ctx({}, { userTexts: ['remember a, b and c'] })
    expect((await run(c, 'remember', save({ text: 'a' }))).isError).toBe(false)
    expect((await run(c, 'remember', save({ text: 'b' }))).isError).toBe(false)
    const third = await run(c, 'remember', save({ text: 'c' }))
    expect(third.isError).toBe(true)
    expect(c.memory.items).toHaveLength(2)
  })

  it('numbers in the text must be ones the person typed', async () => {
    const c = ctx({}, { userTexts: ['remember I train at 6'] })
    expect((await run(c, 'remember', save({ text: 'Trains at 6 am' }))).isError).toBe(false)
    const bad = await run(c, 'remember', save({ text: 'Weighs 80 kg' }))
    expect(bad.json.rejected).toBe('Use only numbers the person typed.')
  })

  it('keeps the person\'s words: no banned phrase, at most 160 characters, a valid end date', async () => {
    const c = ctx({}, { userTexts: ['remember my diet'] })
    expect((await run(c, 'remember', save({ text: `Eats ${['allergy', 'safe'].join('-')} food` }))).isError).toBe(true)
    expect((await run(c, 'remember', save({ text: 'x'.repeat(161) }))).isError).toBe(true)
    expect((await run(c, 'remember', save({ text: ' ' }))).isError).toBe(true)
    expect((await run(c, 'remember', save({ endsOn: '2026-11-01' }))).json.rejected).toBe('That date has already passed.')
    expect((await run(c, 'remember', save({ startsOn: '2026-12-02', endsOn: '2026-12-01' }))).isError).toBe(true)
    expect((await run(c, 'remember', save({ endsOn: 'soon' }))).isError).toBe(true)
    expect((await run(c, 'remember', save({ kind: 'food', limitArea: 'shoulder' }))).isError).toBe(true)
    expect(c.memory.items).toHaveLength(0)
  })

  it('a limit area makes it a body memory, an end date is kept, and the same words are not kept twice', async () => {
    const c = ctx({}, { userTexts: ['remember: travelling until the 29th'] })
    const r = await run(c, 'remember', save({ text: 'Travelling, hotel gym', endsOn: '2026-11-29' }))
    expect(r.memory).toMatchObject({ status: 'saved', memory: { endsOn: '2026-11-29', kind: 'life' } })
    const body = await run(ctx({}, { userTexts: ['remember my shoulder'] }), 'remember', save({ text: 'Shoulder', limitArea: 'shoulder' }))
    expect(body.memory).toMatchObject({ memory: { kind: 'body', limitArea: 'shoulder' } })
    const again = await run(c, 'remember', save({ text: 'travelling, hotel gym' }))
    expect(again.json.alreadyKept).toBe(true)
    expect(c.memory.items).toHaveLength(1)
  })

  it('op list returns the current memories, newest first, without ids, and says how many it read', async () => {
    const mem = memStore([
      { id: 'a', text: 'Old note', kind: 'life', source: 'said', createdAt: 1, updatedAt: 1 },
      { id: 'b', text: 'Trip', kind: 'life', source: 'said', endsOn: '2026-11-29', createdAt: 3, updatedAt: 3 },
      { id: 'c', text: 'Over', kind: 'life', source: 'said', endsOn: '2026-11-01', createdAt: 2, updatedAt: 2 },
    ])
    const c = ctx({}, { memory: mem })
    const r = await run(c, 'remember', { op: 'list' })
    expect(r.json.memories).toEqual([{ text: 'Trip', kind: 'life', endsOn: '2026-11-29' }, { text: 'Old note', kind: 'life' }])
    expect(r.memory).toEqual({ status: 'listed', count: 2 })
    expect(r.done).toBe('READ 2 MEMORIES')
    expect(c.memoryCards).toBe(0)
  })

  it('the list may be longer than 4 KB but never over the route\'s 8 KB', async () => {
    const many: Memory[] = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, text: `${'word '.repeat(32)}${i}`.slice(0, 160), kind: 'life', source: 'said', createdAt: i, updatedAt: i }))
    const r = await run(ctx({}, { memory: memStore(many) }), 'remember', { op: 'list' })
    expect(r.content.length).toBeGreaterThan(TOOL_RESULT_MAX)
    expect(r.content.length).toBeLessThanOrEqual(8_000)
    expect(r.isError).toBe(false)
  })
})
