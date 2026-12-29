// Goal dates in a comparison, and the monthly need (audit P1-5). Invented records only.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, DEFAULT_ACCOUNTS } from '../src/data/model.ts'
import { demoOps } from '../src/data/demo.ts'
import { templateScenario } from '../src/logic/templates.ts'
import { goalNeed } from '../src/logic/goals.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

describe('the monthly need of a dated goal', () => {
  it('spreads what is left over the months, rounded up', () => {
    expect(goalNeed({ target: 320_000, allocated: 90_000, targetDate: '2027-07-01' }, '2026-12-29')).toBe(32_858)
    expect(goalNeed({ target: 100, allocated: 200, targetDate: '2027-07-01' }, '2026-12-29')).toBe(0)
    expect(goalNeed({ target: 100, targetDate: '' }, '2026-12-29')).toBeNull()
  })
})

describe('goal dates with and without a change', () => {
  it('pushes a goal back when a cost takes the money for it', () => {
    const db: any = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    for (const o of demoOps('2026-12-29')) if (o.v) db[o.c].set(o.id, { ...o.v, id: o.id })
    const change = { name: '', date: '2027-01-01', amount: 900_000, pay: 'cash' as const, downPayment: 0, rateBp: 0, loanMonths: 0, jobId: '', jobName: '' }
    const [now, then] = engine('analyze', { ...toWorld(db, '2026-12-29', ''), scenarios: [{ id: 'x', ...templateScenario('monthly', change) }] }).scenarios.results
    expect(now.goalDates.length).toBeGreaterThan(0)
    expect(then.goalDates.map((g: any) => g[0])).toEqual(now.goalDates.map((g: any) => g[0]))
    expect(then.goalDates).not.toEqual(now.goalDates)
  })
})

describe('a goal and the account behind it', () => {
  it('is flagged when money has left the account', () => {
    const db: any = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    for (const o of demoOps('2026-12-29')) if (o.v) db[o.c].set(o.id, { ...o.v, id: o.id })
    const short = () => engine('analyze', toWorld(db, '2026-12-29', '2026-12')).plan.backing.filter((b: any) => b.deficit > 0)
    expect(short()).toEqual([])
    db.txns.set('mv', { id: 'mv', date: '2026-12-28', description: 'Moved out', postings: [{ accountId: 'sav', amount: -4_000_000 }, { accountId: 'chk', amount: 4_000_000 }] })
    expect(short().map((b: any) => b.account)).toEqual(['Rainy-day savings'])
  })
})
