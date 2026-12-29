// A bill is saved with a category (audit P1-1). Invented names only.
import { describe, expect, it } from 'vitest'
import { emptyDB, DEFAULT_ACCOUNTS } from '../src/data/model.ts'
import { billCategory } from '../src/logic/billcategory.ts'
import { withCategory } from '../src/ui/bills.tsx'

const home = () => {
  const db: any = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  return db
}

describe('a bill category', () => {
  it('is guessed from words in the name', () => {
    const db = home()
    expect([billCategory(db, 'City Power and Water'), billCategory(db, 'Shield Auto Insurance'), billCategory(db, 'Rent'), billCategory(db, 'Zzz')])
      .toEqual(['utilities', 'insurance', 'housing', null])
  })
  it('follows earlier entries for the same payee first', () => {
    const db = home()
    db.txns.set('t', { id: 't', date: '2026-12-01', description: 'Gym Water', postings: [{ accountId: 'entertainment', amount: 100 }] })
    expect(billCategory(db, 'Gym Water')).toBe('entertainment')
  })
  it('is required of a bill, and not of income', () => {
    const db = home()
    expect(withCategory(db, { kind: 'bill', name: 'Rent', categoryId: '' }).categoryId).toBe('housing')
    expect(withCategory(db, { kind: 'income', name: 'Zzz', categoryId: '' }).categoryId).toBe('')
    expect(() => withCategory(db, { kind: 'bill', name: 'Zzz', categoryId: '' })).toThrow('Choose a category')
  })
})
