import { describe, expect, it } from 'vitest'
import { emptyDB, type DB, type Op } from '../src/data/model.ts'
import { balanceItems, balanceOps, differences, ledgerOn } from '../src/logic/balances.ts'
import { spendingChanges, coverage } from '../src/logic/home.ts'

const rec = (c: any, v: any): Op => ({ c, id: v.id, v })
const apply = (db: DB, ops: Op[]) => { for (const o of ops) o.v ? db[o.c].set(o.id, o.v) : db[o.c].delete(o.id); return db }
const account = (id: string, kind: string, subtype: string) => rec('accounts', { id, name: id, kind, subtype, necessity: '', closed: false })
const txn = (id: string, date: string, from: string, to: string, amount: number) => rec('txns', { id, date, description: id, postings: [{ accountId: from, amount }, { accountId: to, amount: -amount }] })
const db = () => apply(emptyDB(), [account('chk', 'asset', 'checking'), account('visa', 'liability', 'creditCard'), account('k401', 'asset', 'retirement'), account('food', 'expense', ''), account('fun', 'expense', ''),
  txn('open', '2026-11-01', 'chk', 'opening-balances', 100_000), txn('a', '2026-11-10', 'chk', 'food', -10_000), txn('b', '2026-12-10', 'chk', 'food', -25_000), txn('c', '2026-12-11', 'visa', 'fun', -5_000),
  rec('assets', { id: 'house', name: 'Home', class: 'property', accountId: '' })])
const DAY = '2026-12-28'
const entry = (id: string, amount: number, extra: object = {}) => ({ id, amount, ...extra })

describe('updating balances', () => {
  it('lists every asset and open account once', () => {
    expect(balanceItems(db()).map((i) => [i.id, i.kind, i.owed])).toEqual([['chk', 'ledger', false], ['visa', 'ledger', true], ['k401', 'value', false], ['house', 'value', false]])
  })
  it('records a value for property and retirement, once per date', () => {
    const d = db()
    apply(d, balanceOps(d, [entry('house', 400_000_00), entry('k401', 90_000_00)], DAY).ops)
    apply(d, balanceOps(d, [entry('house', 410_000_00)], DAY).ops)
    expect([...d.valuations.values()].map((v) => [v.id, v.value])).toEqual([[`house|${DAY}`, 410_000_00], [`k401|${DAY}`, 90_000_00]])
  })
  it('compares a bank balance with the records and changes nothing unless asked', () => {
    const d = db()
    const out = balanceOps(d, [entry('chk', 60_000), entry('visa', 5_000)], DAY)
    expect(out.results).toEqual([{ id: 'chk', name: 'chk', difference: -5_000 }, { id: 'visa', name: 'visa', difference: 0 }])
    apply(d, out.ops)
    expect(d.valuations.size).toBe(0)
    expect(ledgerOn(d, 'chk', DAY)).toBe(65_000)
    expect(differences(d)).toEqual([{ id: 'chk', name: 'chk', date: DAY, difference: -5_000 }])
  })
  it('drops the difference once the missing entry arrives', () => {
    const d = db()
    apply(d, balanceOps(d, [entry('chk', 60_000)], DAY).ops)
    apply(d, [txn('late', '2026-12-20', 'chk', 'food', -5_000)])
    expect(differences(d)).toEqual([])
  })
  it('adds an adjustment that is not counted as spending', () => {
    const d = db()
    apply(d, balanceOps(d, [entry('chk', 60_000, { adjust: true })], DAY).ops)
    expect(ledgerOn(d, 'chk', DAY)).toBe(60_000)
    expect(differences(d)).toEqual([])
    expect(d.txns.get(`adjust-chk-${DAY}`)!.postings[1].accountId).toBe('opening-balances')
  })
  it('takes a card as the amount owed and leaves blank rows alone', () => {
    const d = db()
    const out = balanceOps(d, [entry('visa', 7_000), { id: 'chk', amount: null }], DAY)
    expect(out.results).toEqual([{ id: 'visa', name: 'visa', difference: -2_000 }])
  })
})

describe('the Home figures', () => {
  it('names the biggest spending changes between the last two full months', () => {
    expect(spendingChanges(db(), '2027-01-05')).toEqual({ month: '2026-12', prior: '2026-11', total: 30_000, before: 10_000, changes: [{ name: 'food', now: 25_000, before: 10_000 }, { name: 'fun', now: 5_000, before: 0 }] })
    expect(spendingChanges(db(), '2026-11-05')).toBeNull()
  })
  it('says nothing about coverage without pay or spending', () => {
    expect(coverage({ budget: { baseline: null }, plan: { spendingKnown: true } })).toBeNull()
    expect(coverage({ budget: { baseline: 150 }, plan: { spendingKnown: true, taxFundingAlone: 10, feasibility: { spending: 80, minimums: 10 } } })).toEqual({ baseline: 150, required: 100, bp: 15_000 })
  })
})
