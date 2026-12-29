// The figures ahead: one forecast, with every entered cost and every saved dollar in it.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { demoOps } from '../src/data/demo.ts'
import { emptyDB, toWorld } from '../src/data/model.ts'
import { valuedBalance } from '../src/logic/balances.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const TODAY = '2026-12-28'
function world() {
  const db = emptyDB()
  for (const o of demoOps(TODAY)) db[o.c].set(o.id, o.v!)
  return structuredClone(toWorld(db, TODAY, '2026-12')) as any
}
const run = (w: any) => engine('analyze', w)
const at = (a: any, months: number) => a.scenarios.results[0].horizons.find((h: any) => h.months === months)

describe('tax bills that are entered', () => {
  // The sample: a 3,200 bill due in April against an 1,800 reserve.
  const without = () => { const w = world(); w.household.taxItems = []; return run(w) }

  it('leave savings and net worth on their due date, the reserve first', () => {
    const a = run(world()), b = without()
    expect(at(a, 3)).toEqual(at(b, 3)) // not due yet
    expect(at(b, 6).netWorth - at(a, 6).netWorth).toBeGreaterThanOrEqual(320_000)
    // Only what the reserve does not cover comes out of savings and repayment.
    expect(at(b, 6).savings + at(a, 6).debt - at(a, 6).savings - at(b, 6).debt).toBeGreaterThanOrEqual(140_000)
    expect(at(b, 6).savings - at(a, 6).savings).toBeLessThan(320_000)
  })
  it('that are overdue are still paid, and paid ones are not', () => {
    const w = world()
    w.household.taxItems[0].dueDate = '2026-11-01'
    expect(without().scenarios.results[0].horizons[0].netWorth - at(run(w), 3).netWorth).toBeGreaterThanOrEqual(320_000)
    w.household.taxItems[0].paid = 320_000
    expect(at(run(w), 3)).toEqual(at(without(), 3))
  })
})

describe('savings ahead', () => {
  it('counts money in a savings account that no goal holds', () => {
    const w = world()
    w.txns.push({ id: 'more', date: '2026-12-01', description: 'Extra', postings: [{ accountId: 'sav', amount: 1_000_000 }, { accountId: 'opening-balances', amount: -1_000_000 }] })
    expect(at(run(w), 3).savings - at(run(world()), 3).savings).toBe(1_000_000)
  })
  it('starts from checking to spare plus all of the savings account', () => {
    const a = run(world())
    const cash = a.plan.backing.find((x: any) => x.account === 'Checking and cash')
    expect(a.scenarios.results[0].monthlySavings[0]).toBe(cash.balance - cash.claimed - a.budget.safe.floor + a.balances.sav)
  })
})

describe('the Plan chart', () => {
  it('is the forecast Home shows', () => {
    const r = run(world()).scenarios.results[0]
    expect(r.monthlyDebt).toHaveLength(61)
    for (const h of r.horizons) expect([r.monthlySavings[h.months], r.monthlyDebt[h.months]]).toEqual([h.savings, h.debt])
  })
  it('does not also repay or save what is set to be invested', () => {
    const w = world()
    const a = run(w)
    w.assumptions.monthlyInvest = 0
    const none = run(w)
    const used = (x: any) => x.plan.chosen.points[0].debt - x.plan.chosen.points[3].debt + x.plan.chosen.points[3].savings - x.plan.chosen.points[0].savings
    expect(used(none) - used(a)).toBeGreaterThanOrEqual(3 * 25_000 - 100)
    expect(used(none) - used(a)).toBeLessThanOrEqual(3 * 25_000 + 1_000)
  })
})

describe('account balances', () => {
  it('shows the value Wealth uses when there is a newer one', () => {
    const a = run(world())
    const line = a.wealth.lines.find((l: any) => l.id === 'k401')
    expect(valuedBalance(a, 'k401')).toEqual({ value: line.value, asOf: line.asOf })
    expect(line.value).not.toBe(a.balances.k401)
    expect(valuedBalance(a, 'chk')).toBeNull()
  })
})
