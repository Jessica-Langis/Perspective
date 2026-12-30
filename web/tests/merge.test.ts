import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB, type Op } from '../src/data/model.ts'
import { mergeOps } from '../src/logic/merge.ts'

const run = (db: DB, ops: Op[]) => ops.forEach((o) => { if (o.v) db[o.c].set(o.id, o.v as any); else db[o.c].delete(o.id) })

describe('the shorter category list', () => {
  it('moves entries, rules and targets once, and adds targets together', () => {
    const db: DB = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, { ...a })
    for (const id of ['home', 'gifts', 'clothing', 'travel', 'interest']) db.accounts.set(id, { id, name: id, kind: 'expense' } as any)
    db.accounts.set('taxes', { id: 'taxes', name: 'Taxes and fees', kind: 'expense' } as any)
    db.txns.set('t', { id: 't', date: '2026-12-01', description: 'x', locked: true, postings: [{ accountId: 'chk', amount: -10 }, { accountId: 'gifts', amount: 4 }, { accountId: 'home', amount: 6 }] } as any)
    db.rules.set('r', { id: 'r', contains: 'x', categoryId: 'travel' } as any)
    const target = (categoryId: string, fromMonth: string, amount: number) => db.targets.set(`${categoryId}|${fromMonth}`, { id: `${categoryId}|${fromMonth}`, categoryId, fromMonth, amount } as any)
    target('shopping', '', 100); target('gifts', '', 20); target('clothing', '2026-06', 5)

    run(db, mergeOps(db))
    expect((db.txns.get('t') as any).postings.map((p: any) => p.accountId)).toEqual(['chk', 'shopping', 'housing'])
    expect(db.rules.get('r')!.categoryId).toBe('entertainment')
    expect([...db.targets.values()].map((t) => [t.id, t.amount]).sort()).toEqual([['shopping|', 120], ['shopping|2026-06', 125]])
    expect([db.accounts.get('gifts')!.closed, db.accounts.get('taxes')!.name]).toEqual([true, 'Fees and taxes'])
    expect(mergeOps(db)).toEqual([])
  })

  it('does nothing for a household that never had the old ones', () => {
    const db: DB = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    expect(mergeOps(db)).toEqual([])
  })
})
