import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB, type Op } from '../src/data/model.ts'
import { mergeOps, travelOps } from '../src/logic/merge.ts'
import { isTravel } from '../src/logic/rules.ts'
import { consumerDebt, loanPayment, withLoans } from '../src/logic/loans.ts'
import { ledger, period, retainedMoves, sideTotals } from '../src/logic/spending.ts'

const run = (db: DB, ops: Op[]) => ops.forEach((o) => { if (o.v) db[o.c].set(o.id, o.v as any); else db[o.c].delete(o.id) })
const house = () => { const db: DB = emptyDB(); for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, { ...a }); return db }

describe('the shorter category list', () => {
  it('moves entries, rules and targets once, tags them, and adds targets together', () => {
    const db = house()
    const was = { utilities: 'Utilities', insurance: 'Insurance', gifts: 'Gifts and giving', entertainment: 'Entertainment', 'interest-income': 'Interest and dividends' }
    for (const [id, name] of Object.entries(was)) db.accounts.set(id, { id, name, kind: id === 'interest-income' ? 'income' : 'expense' } as any)
    db.accounts.set('housing', { ...db.accounts.get('housing')!, name: 'Housing' })
    const txn = (id: string, description: string, accountId: string) => db.txns.set(id, { id, date: '2026-12-01', description, locked: true, postings: [{ accountId: 'chk', amount: -10 }, { accountId, amount: 10 }] } as any)
    txn('u', 'Power', 'utilities'); txn('a', 'Auto insurance', 'insurance'); txn('h', 'Homeowners insurance', 'insurance'); txn('d', 'Dental plan', 'insurance'); txn('i', 'Interest paid', 'interest-income')
    db.rules.set('r', { id: 'r', contains: 'x', categoryId: 'entertainment' } as any)
    const target = (categoryId: string, fromMonth: string, amount: number) => db.targets.set(`${categoryId}|${fromMonth}`, { id: `${categoryId}|${fromMonth}`, categoryId, fromMonth, amount } as any)
    target('shopping', '', 100); target('gifts', '', 20); target('entertainment', '2026-06', 5)

    run(db, mergeOps(db))
    const at = (id: string) => (db.txns.get(id) as any).postings[1]
    expect(['u', 'a', 'h', 'd', 'i'].map((x) => at(x).accountId)).toEqual(['housing', 'transport', 'housing', 'health', 'pay'])
    expect(at('u').tags).toEqual(['utilities'])
    expect((db.txns.get('i') as any).incomeClass).toBe('other')
    expect(db.rules.get('r')!.categoryId).toBe('shopping')
    expect([...db.targets.values()].map((t) => [t.id, t.amount]).sort()).toEqual([['shopping|', 120], ['shopping|2026-06', 125]])
    expect([db.accounts.get('gifts')!.closed, db.accounts.get('housing')!.name]).toEqual([true, 'Home'])
    expect(mergeOps(db)).toEqual([])
  })

  it('renames the earlier default even after the move has run', () => {
    const db = house()
    db.settings.set('merged-categories-2', { id: 'merged-categories-2', value: true } as any)
    db.accounts.set('shopping', { ...db.accounts.get('shopping')!, name: 'Shopping and fun' })
    run(db, mergeOps(db))
    expect(db.accounts.get('shopping')!.name).toBe('Entertainment and shopping')
    expect(mergeOps(db)).toEqual([])
  })

  it('brings Travel back once, with what was tagged or is plainly a booking', () => {
    const db = house()
    db.accounts.set('travel', { ...db.accounts.get('travel')!, closed: true })
    const txn = (id: string, description: string, extra: object = {}, tags?: string[]) => db.txns.set(id, { id, date: '2026-12-01', description, ...extra, postings: [{ accountId: 'chk', amount: -10 }, { accountId: 'shopping', amount: 10, tags }] } as any)
    txn('a', 'Sky tickets', { locked: true }, ['travel']); txn('b', 'Harbor Hotel'); txn('c', 'Harbor Hotel', { locked: true }); txn('d', 'Book Shop')
    run(db, travelOps(db, isTravel))
    expect(['a', 'b', 'c', 'd'].map((x) => (db.txns.get(x) as any).postings[1].accountId)).toEqual(['travel', 'travel', 'shopping', 'shopping'])
    expect(db.accounts.get('travel')!.closed).toBe(false)
    expect(travelOps(db, isTravel)).toEqual([])
  })

  it('does nothing for a new household', () => {
    expect(mergeOps(house())).toEqual([])
  })
})

describe('loan payments', () => {
  it('counts the whole payment as spending under what the loan is for, and still reconciles', () => {
    const db = house()
    db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
    db.accounts.set('boat', { id: 'boat', name: 'Boat loan', kind: 'liability', subtype: 'loan' } as any)
    db.txns.set('p', { id: 'p', date: '2026-12-05', description: 'Boat payment', postings: [{ accountId: 'chk', amount: -500 }, { accountId: 'boat', amount: 400 }, { accountId: 'taxes', amount: 100 }] } as any)
    expect(loanPayment(db, db.txns.get('p') as any)).toMatchObject({ categoryId: 'transport', amount: 500 })
    const l = ledger(db, { recurring: [], insights: {}, plan: {} }, '2026-12-20'), p = period(l, '2026-12')
    expect(sideTotals(l, p.current).spending).toBe(500)
    expect(l.rows.map((r) => [r.categoryId, r.amount])).toEqual([['transport', 400], ['transport', 100]]) // principal and interest, apart
    expect(retainedMoves(l, p.current.ranges).lines).toEqual([{ label: 'Taken from checking and cash', value: -500 }])
    const budget = withLoans(db, { actualTotal: 100, lines: [{ categoryId: 'transport', name: 'Vehicles', actual: 0, projected: 0, target: 400, status: 'ok' }, { categoryId: 'taxes', name: 'Financial', actual: 100, projected: 100, target: 0, status: 'noTarget' }] }, '2026-12')
    expect([budget.actualTotal, budget.lines.map((x: any) => [x.name, x.actual, x.status])]).toEqual([500, [['Financial', 0, 'noTarget'], ['Vehicles', 500, 'over']]])
  })
})

describe('consumer debt', () => {
  it('counts cards and student loans, not the mortgage or vehicle loans', () => {
    const db = house()
    for (const [id, name, subtype] of [['visa', 'Home Depot card', 'creditCard'], ['stu', 'Student loan', 'loan'], ['mtg', 'Mortgage', 'loan'], ['car', 'Car loan', 'loan'], ['boat', 'Boat loan', 'loan']])
      db.accounts.set(id, { id, name, subtype, kind: 'liability' } as any)
    for (const [i, id] of ['visa', 'stu', 'mtg', 'car', 'boat'].entries()) db.txns.set(id, { id, date: '2026-12-01', description: 'Opening', postings: [{ accountId: id, amount: -(i + 1) * 100 }, { accountId: 'opening-balances', amount: (i + 1) * 100 }] } as any)
    expect(consumerDebt(db, '2026-12-30')).toEqual({ owed: 300, recorded: true })
    expect(consumerDebt(db, '2025-12-30')).toEqual({ owed: 0, recorded: false })
  })
})
