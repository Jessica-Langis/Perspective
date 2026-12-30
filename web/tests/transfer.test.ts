import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { ledger, period, retainedMoves, sideTotals } from '../src/logic/spending.ts'
import { categorySide } from '../src/logic/rules.ts'

describe('the Transfer category', () => {
  it('counts as neither spending, income nor savings', () => {
    const db: DB = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
    const put = (id: string, category: string, cents: number) => db.txns.set(id, { id, date: '2026-12-10', description: id, postings: [{ accountId: 'chk', amount: -cents }, { accountId: category, amount: cents }] } as any)
    put('food', 'groceries', 5000); put('away', 'transfer', 40_000)
    const l = ledger(db, { recurring: [], insights: {}, plan: {} }, '2026-12-20'), p = period(l, '2026-12')
    const t = sideTotals(l, p.current)
    expect([t.spending, t.income]).toEqual([5000, 0])
    const moved = retainedMoves(l, p.current.ranges)
    expect(moved.lines).toEqual([{ label: 'Taken from checking and cash', value: -5000 }])
    expect(categorySide(db, db.txns.get('away') as any)?.accountId).toBe('transfer')
  })
})
