import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { subscriptions, summary } from '../src/logic/subscriptions.ts'

const TODAY = '2026-12-20'
function house() {
  const db: DB = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  let n = 0
  const charge = (date: string, description: string, cents: number, category = 'subscriptions') => {
    const id = `t${++n}`
    db.txns.set(id, { id, date, description, postings: [{ accountId: 'chk', amount: -cents }, { accountId: category, amount: cents }] } as any)
  }
  const monthly = (name: string, cents: number[], category?: string) => cents.forEach((c, i) => charge(`2026-${String(12 - cents.length + 1 + i).padStart(2, '0')}-08`, name, c, category))
  return { db, charge, monthly, find: (name: string) => subscriptions(db, TODAY).filter((s) => s.name.toLowerCase().startsWith(name)) }
}

describe('subscriptions', () => {
  it('finds repeating choices and their yearly cost, with a price rise', () => {
    const h = house()
    h.monthly('Netflix', [1500, 1500, 1500, 1500, 1800, 1800])
    expect(h.find('netflix')).toMatchObject([{ cadence: 'monthly', amount: 1800, yearly: 21_600, was: 1500, stopped: false }])
  })

  it('leaves out essential bills, varying shopping and weekly habits', () => {
    const h = house()
    h.monthly('City Power', [9000, 9000, 9000, 9000], 'utilities')
    h.monthly('Landlord', [150_000, 150_000, 150_000], 'housing')
    h.monthly('Outfitters', [2500, 9800, 4100, 12_000], 'shopping')
    for (const d of ['11-02', '11-09', '11-16', '11-23', '11-30']) h.charge(`2026-${d}`, 'Corner Cafe', 600, 'dining')
    expect(subscriptions(h.db, TODAY)).toEqual([])
  })

  it('separates two services billed by one payee and survives a missed month', () => {
    const h = house()
    h.monthly('Apple Bill', [299, 299, 299, 299]); h.monthly('Apple Bill', [1699, 1699, 1699, 1699])
    for (const m of ['05', '06', '08', '09', '10', '11', '12']) h.charge(`2026-${m}-03`, 'Family Fitness', 6400)
    expect(h.find('apple').map((s) => s.amount).sort((a, b) => a - b)).toEqual([299, 1699])
    expect(h.find('family')).toMatchObject([{ cadence: 'monthly' }])
  })

  it('totals what is still charging, and not what has stopped', () => {
    const h = house()
    h.monthly('Netflix', [1500, 1500, 1500]); h.monthly('Hulu', [1000, 1000, 1000])
    for (const m of ['03', '04', '05']) h.charge(`2026-${m}-02`, 'Old Magazine', 800)
    expect(summary(subscriptions(h.db, TODAY))).toMatchObject({ yearly: 30_000, monthly: 2500 })
    expect(h.find('old')).toMatchObject([{ stopped: true }])
  })
})
