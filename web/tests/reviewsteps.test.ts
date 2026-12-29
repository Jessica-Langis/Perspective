// The review shows only what needs doing (audit P1-7). Invented records only.
import { describe, expect, it } from 'vitest'
import { emptyDB, DEFAULT_ACCOUNTS, UNCAT_OUT } from '../src/data/model.ts'
import { stepsToDo, raisedCharges } from '../src/logic/reviewsteps.ts'

const quiet: any = { cash: { events: [], duplicates: [] }, wealth: { lines: [] }, guidance: { recommendations: [] }, insights: {}, recurring: [] }

describe('review steps', () => {
  it('has nothing to do in an empty week', () => {
    expect(stepsToDo(emptyDB(), quiet, '2026-12-29', 'weekly')).toEqual([])
    expect(stepsToDo(emptyDB(), quiet, '2026-12-29', 'monthly')).toEqual(['What changed'])
  })
  it('keeps only the steps with work', () => {
    const db: any = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' })
    db.txns.set('t', { id: 't', date: '2026-12-28', description: 'Shop', postings: [{ accountId: 'chk', amount: -500 }, { accountId: UNCAT_OUT, amount: 500 }] })
    expect(stepsToDo(db, quiet, '2026-12-29', 'weekly')).toEqual(['New entries', 'Name the unnamed'])
    const bills = { ...quiet, cash: { events: [{ amount: -100, date: '2027-01-02' }], duplicates: [] } }
    expect(stepsToDo(db, bills, '2026-12-29', 'weekly')).toContain('Bills coming')
  })
})

describe('a charge that went up', () => {
  it('is matched to its scheduled bill, which may already expect the new amount', () => {
    const db: any = emptyDB()
    db.schedules.set('s', { id: 's', name: 'Streambox', kind: 'bill', amount: 1599 })
    const a = { ...quiet, recurring: [{ name: 'streambox', cadence: 'monthly', low: 1599, high: 1899, lastDate: '2026-12-10', rows: [{ txnId: 'a', amount: 1599 }, { txnId: 'b', amount: 1599 }, { txnId: 'c', amount: 1899 }] }] }
    const [raised] = raisedCharges(db, a, '2026-12-29')
    expect([raised.bill?.id, raised.amount]).toEqual(['s', 1899])
    expect(stepsToDo(db, a, '2026-12-29', 'monthly')).toContain('Bills that changed')
    db.schedules.get('s').amount = 1899
    expect(stepsToDo(db, a, '2026-12-29', 'monthly')).not.toContain('Bills that changed')
  })
})
