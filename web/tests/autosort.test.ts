import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { autoSortOps } from '../src/logic/sort.ts'

describe('auto-sort', () => {
  it('files what clearly belongs and leaves the rest', () => {
    const db: DB = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
    db.jobs.set('j', { id: 'j', employer: 'Northwind Labs' } as any)
    const put = (id: string, description: string, amount: number) => db.txns.set(id, { id, date: '2026-12-10', description, postings: [{ accountId: 'chk', amount }, { accountId: amount < 0 ? 'uncategorized-expense' : 'uncategorized-income', amount: -amount }] } as any)
    put('a', 'Rent December', -100_000); put('b', 'Blue Door Cafe', -900); put('c', 'NORTHWIND LABS DIRECT DEP', 200_000)
    put('d', 'Transfer to Savings', -5000); put('e', 'Interest paid', 12); put('f', 'Check 1042', -4000); put('g', 'Las Vegas Gifts', -2000)
    const filed = Object.fromEntries(autoSortOps(db).map((o: any) => [o.id, o.v.postings[1].accountId]))
    expect(filed).toEqual({ a: 'housing', b: 'dining', c: 'pay', d: 'transfer', e: 'interest-income' })
  })
})
