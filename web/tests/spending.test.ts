// The household situations the spending overhaul has to read correctly. All invented.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { DEFAULT_ACCOUNTS, emptyDB, toWorld, type Collection, type DB } from '../src/data/model.ts'
import { breakdown, changes, coverageByPrimary, extraPayDates, ledger, period } from '../src/logic/spending.ts'
import { health, picture, snapshot } from '../src/logic/health.ts'
import { buildInsights, perMonth, score, type Insight } from '../src/logic/insights.ts'
import { progress, trackOps } from '../src/logic/intentions.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const TODAY = '2026-12-10'
const MONTHS = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']

function house() {
  const db = emptyDB()
  let n = 0
  const put = (c: Collection, v: any) => { db[c].set(v.id, v); return v }
  for (const a of DEFAULT_ACCOUNTS) put('accounts', a)
  const account = (id: string, name: string, kind: string, subtype: string) => put('accounts', { id, name, kind, subtype, necessity: '', closed: false })
  account('chk', 'Checking', 'asset', 'checking'); account('sav', 'Savings', 'asset', 'savings')
  account('card', 'Card', 'liability', 'creditCard'); account('loan', 'Car loan', 'liability', 'loan')
  const txn = (date: string, description: string, from: string, amount: number, to: string, extra: object = {}) =>
    put('txns', { id: `t${++n}`, date, description, postings: [{ accountId: from, amount }, { accountId: to, amount: -amount }], ...extra })
  const spend = (date: string, who: string, cents: number, category: string, extra: object = {}) => txn(date, who, 'chk', -cents, category, extra)
  const pay = (date: string, who: string, cents: number, extra: object = {}) => txn(date, who, 'chk', cents, 'pay', extra)
  /** Ordinary months: two pays, rent, groceries, a meal out and a purchase late in the month. */
  const ordinary = (months = MONTHS) => months.forEach((m) => {
    pay(`${m}-01`, 'Acme Payroll', 250_000); pay(`${m}-15`, 'Acme Payroll', 250_000)
    spend(`${m}-02`, 'Landlord', 150_000, 'housing'); spend(`${m}-06`, 'Green Market', 60_000, 'groceries')
    spend(`${m}-08`, 'Corner Cafe', 10_000, 'dining'); spend(`${m}-24`, 'Outfitters', 10_000, 'shopping')
  })
  return { db, put, txn, spend, pay, ordinary }
}

const read = (db: DB, today = TODAY) => {
  const a = engine('analyze', toWorld(db, today, today.slice(0, 7)))
  const l = ledger(db, a, today)
  return { a, l, insights: buildInsights(db, a, today, l) }
}
const find = (insights: Insight[], id: string) => insights.find((i) => i.id === id || i.id.startsWith(`${id}-`))

describe('spending intelligence', () => {
  it('1 empty household: nothing healthy, nothing projected', () => {
    const h = house()
    const { a, l, insights } = read(h.db)
    expect(health(h.db, a, l).map((x) => x.status)).toEqual(Array(7).fill('unknown'))
    expect(snapshot(h.db, a, l, period(l, l.current)).map((f) => [f.value, f.state])).toEqual(Array(4).fill([null, 'unavailable']))
    expect(picture(h.db, l)[0]).toMatch(/Nothing is recorded/)
    expect(insights.filter((i) => i.category === 'progress')).toEqual([])
  })

  it('2 partly set up: spending stands, missing income is named', () => {
    const h = house()
    MONTHS.forEach((m) => h.spend(`${m}-21`, 'Green Market', 60_000, 'groceries'))
    const { a, l } = read(h.db)
    const [income, spending, retained] = snapshot(h.db, a, l, period(l, '2026-11'))
    expect(spending.value).toBe(60_000)
    expect([income.value, income.state, retained.value]).toEqual([null, 'unavailable', null])
    expect(health(h.db, a, l).find((x) => x.id === 'independence')!.status).toBe('unknown')
  })

  it('3 and 4 no budget, several months: comparisons still work', () => {
    const h = house(); h.ordinary()
    const { a, l } = read(h.db)
    expect(h.db.targets.size).toBe(0)
    expect(l.lastComplete).toBe('2026-11')
    expect(period(l, '2026-11').against).toEqual(['2026-08', '2026-09', '2026-10'])
    const [income, spending, retained] = snapshot(h.db, a, l, period(l, '2026-11'))
    expect([income.value, spending.value, retained.value]).toEqual([500_000, 230_000, 270_000])
    expect(spending.compare).toBe(230_000)
    expect(breakdown(l, period(l, '2026-11'), 'category')[0]).toMatchObject({ key: 'Housing', value: 150_000 })
  })

  it('5 an incomplete month is neither compared nor hidden', () => {
    const h = house(); h.ordinary(MONTHS.slice(0, 6))
    h.spend('2026-11-03', 'Green Market', 5_000, 'groceries')
    const { l, insights } = read(h.db)
    expect(l.state('2026-11')).toMatchObject({ state: 'partial' })
    expect(l.lastComplete).toBe('2026-10')
    expect(find(insights, 'partial-2026-11')?.blocking).toBe(true)
    expect(find(insights, 'change')).toBeUndefined()
    // This month is compared with the same days, not with whole months.
    h.spend('2026-12-02', 'Landlord', 150_000, 'housing')
    const now = period(read(h.db).l, '2026-12')
    expect([now.partial, now.through]).toEqual([true, 10])
  })

  it('6 two jobs stay apart, and reliance on the second is shown', () => {
    const h = house(); h.ordinary()
    MONTHS.forEach((m) => { h.pay(`${m}-20`, 'Weekend Clinic', 100_000, { incomeClass: 'supplemental' }); h.spend(`${m}-21`, 'Big Store', 320_000, 'shopping') })
    const { l, insights } = read(h.db)
    const t = l.totals('2026-11')
    expect([t.primary, t.supplemental]).toEqual([500_000, 100_000])
    expect(coverageByPrimary(l)).toMatchObject({ primary: 500_000, outgo: 550_000, gap: 50_000 })
    expect(find(insights, 'dependency')).toMatchObject({ category: 'risk', impact: 50_000 })
  })

  it('7 an extra pay date is not a raise', () => {
    const h = house()
    h.put('jobs', { id: 'j', employer: 'Acme', frequency: 'biweekly', firstPayDate: '2026-05-01', grossPerPay: 300_000, supplemental: false, changes: [] })
    for (const d of ['05-01', '05-15', '06-12', '06-26', '07-10', '07-24', '08-07', '08-21', '09-04', '09-18', '10-02', '10-16', '10-30']) h.pay(`2026-${d}`, 'Acme Payroll', 200_000)
    const { l, insights } = read(h.db, '2026-11-05')
    expect(extraPayDates(l, '2026-10')).toEqual(['Acme'])
    expect(find(insights, 'extrapay')?.why).toMatch(/not a raise/)
  })

  it('8 a large trip counts in the total but not in habits', () => {
    const h = house(); h.ordinary()
    h.put('projects', { id: 'trip', name: 'Trip' })
    h.spend('2026-11-18', 'Sky Airways', 300_000, 'travel', { projectId: 'trip' })
    const { l, insights } = read(h.db)
    expect(l.totals('2026-11')).toMatchObject({ spending: 530_000, ordinary: 230_000 })
    expect(find(insights, 'irregular-2026-11')?.impact).toBe(300_000)
    expect(find(insights, 'change-Travel')).toBeUndefined()
    expect(picture(h.db, l)[0]).toMatch(/planned or one-off/)
  })

  it('9 more restaurant visits are named as the driver', () => {
    const h = house(); h.ordinary()
    for (let d = 10; d < 18; d++) h.spend(`2026-11-${d}`, 'Corner Cafe', 9_500, 'dining')
    const { l, insights } = read(h.db)
    const dining = changes(l, period(l, '2026-11')).find((c) => c.key === 'Dining out')!
    expect(dining.delta).toBe(76_000)
    expect(dining.driver).toMatch(/more purchases/)
    expect(find(insights, 'change-Dining out')).toMatchObject({ drill: { kind: 'category', key: 'Dining out', month: '2026-11' }, confidence: 'high' })
  })

  it('10 a subscription price rise shows its yearly effect', () => {
    const h = house(); h.ordinary()
    MONTHS.forEach((m, i) => h.spend(`${m}-09`, 'StreamBox', i > 4 ? 1_900 : 1_600, 'subscriptions'))
    // Still reported after the second bill at the new price.
    expect(find(read(h.db).insights, 'price')).toMatchObject({ impact: 3_600, category: 'opportunity' })
  })

  it('11, 12 and 13 card payments, savings transfers and loan principal are not spending', () => {
    const h = house(); h.ordinary()
    h.txn('2026-11-12', 'Book Shop', 'card', -20_000, 'shopping')
    h.txn('2026-11-26', 'Card payment', 'chk', -20_000, 'card')
    h.txn('2026-11-27', 'To savings', 'chk', -80_000, 'sav')
    h.put('txns', { id: 'lp', date: '2026-11-20', description: 'Car loan', postings: [{ accountId: 'chk', amount: -42_000 }, { accountId: 'loan', amount: 36_000 }, { accountId: 'interest', amount: 6_000 }] })
    const { l } = read(h.db)
    const t = l.totals('2026-11')
    expect(t).toMatchObject({ spending: 256_000, saved: 80_000, principal: 36_000 })
    expect(t.byClass.fixed).toBe(156_000)
  })

  it('14 a reduction is measured against what came before, without a budget', () => {
    const h = house(); h.ordinary(MONTHS.slice(0, 5))
    for (const m of MONTHS.slice(0, 5)) h.spend(`${m}-12`, 'Harbor Grill', 30_000, 'dining')
    h.ordinary(MONTHS.slice(5))
    for (const op of trackOps(h.db, 'category', '2026-10', 'dining')) h.db.settings.set(op.id, op.v as any)
    const { l, insights } = read(h.db)
    const p = progress(l, { id: 'category-dining', kind: 'category', category: 'dining', since: '2026-10' })
    expect(p.status).toBe('sustained')
    expect(p.months.map((m) => m.value)).toEqual([10_000, 10_000])
    expect(find(insights, 'intent')).toMatchObject({ level: 'good', category: 'progress' })
  })

  it('15 a saving offset elsewhere is visible', () => {
    const h = house()
    h.ordinary()
    for (const m of MONTHS.slice(0, 6)) h.spend(`${m}-12`, 'Harbor Grill', 30_000, 'dining')
    h.spend('2026-11-13', 'Outfitters', 28_000, 'shopping')
    expect(find(read(h.db).insights, 'swap')?.title).toBe('Dining out fell while Shopping rose')
  })

  it('16 a cash shortage comes first', () => {
    const h = house()
    h.put('txns', { id: 'open', date: '2026-05-01', description: 'Opening balance', postings: [{ accountId: 'chk', amount: 20_000 }, { accountId: 'opening-balances', amount: -20_000 }] })
    MONTHS.forEach((m) => { h.pay(`${m}-25`, 'Acme Payroll', 100_000); h.spend(`${m}-26`, 'Landlord', 100_000, 'housing') })
    h.put('schedules', { id: 'rent', name: 'Landlord', kind: 'bill', every: 'month', amount: 100_000, firstDate: '2026-12-12', categoryId: 'housing', accountId: 'chk', confirmed: true, bills: [] })
    const { insights } = read(h.db)
    expect(insights[0]).toMatchObject({ level: 'act', category: 'risk' })
  })

  it('17 a property with no value qualifies net worth only', () => {
    const h = house(); h.ordinary()
    h.put('assets', { id: 'home', name: 'Home', class: 'property' })
    const { a, l } = read(h.db)
    const states = health(h.db, a, l)
    expect(states.find((x) => x.id === 'wealth')).toMatchObject({ status: 'unknown', confidence: 'Incomplete: Home has no value, so it is left out' })
    expect(snapshot(h.db, a, l, period(l, '2026-11'))[1].state).toBe('recorded')
  })

  it('18 a debt without terms gives no payoff claim', () => {
    const h = house(); h.ordinary()
    h.put('txns', { id: 'owed', date: '2026-05-01', description: 'Opening balance', postings: [{ accountId: 'card', amount: -500_000 }, { accountId: 'opening-balances', amount: 500_000 }] })
    const { a, l } = read(h.db)
    expect(health(h.db, a, l).find((x) => x.id === 'debt')!.status).toBe('unknown')
    expect(a.plan.chosen.payoffs).toEqual([])
  })

  it('19 a steady household sees progress and no invented warnings', () => {
    const h = house(); h.ordinary()
    const { insights } = read(h.db)
    expect(insights.filter((i) => i.category === 'diagnostic' && i.level === 'watch')).toEqual([])
    expect(find(insights, 'change')).toBeUndefined()
  })

  it('20 weeks later, the change is still the first thing compared', () => {
    const h = house(); h.ordinary()
    h.spend('2026-11-19', 'Furniture Barn', 120_000, 'shopping')
    const { l, insights } = read(h.db, '2027-01-04')
    expect(l.state('2026-12').state).not.toBe('complete')
    expect(l.lastComplete).toBe('2026-11')
    expect(find(insights, 'change-Shopping')?.why).toMatch(/one large purchase/)
  })

  it('compares a one-off with a monthly amount as a month’s share', () => {
    const base = { why: '', evidence: [], signature: '', level: 'watch' as const, id: 'x', title: '' }
    const once: Insight = { ...base, impact: 30_000, timeframe: 'once' }, monthly: Insight = { ...base, impact: 30_000, timeframe: 'month' }
    expect(perMonth(once)).toBe(2_500)
    expect(score(monthly, TODAY)).toBeGreaterThan(score(once, TODAY))
  })

  it('takes reimbursements off spending, not onto income', () => {
    const h = house(); h.ordinary()
    h.txn('2026-11-20', 'Employer expenses', 'chk', 4_000, 'reimbursement')
    expect(read(h.db).l.totals('2026-11')).toMatchObject({ income: 500_000, spending: 226_000 })
  })
})
