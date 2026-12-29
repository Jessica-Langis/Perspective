// Updating balances. Property and investments take the typed value. Bank and card
// balances come from transactions, so a statement figure is compared with them.
import { list, OPENING, type DB, type Op, type Txn } from '../data/model.ts'
import { openingBalance } from './pay.ts'

export type Item = { id: string; name: string; kind: 'value' | 'ledger'; owed: boolean }
export type Entry = { id: string; amount: number | null; adjust?: boolean; overdrawn?: boolean }
/** A difference this small is rounding, not a missing entry. */
export const TOLERANCE = 100
const CHECKS = 'balanceChecks'

export function balanceItems(db: DB): Item[] {
  const linked = new Set(list(db, 'assets').map((a) => a.accountId))
  return [
    ...list(db, 'accounts').filter((a) => (a.kind === 'asset' || a.kind === 'liability') && !a.closed && !linked.has(a.id))
      .map((a): Item => ({ id: a.id, name: a.name, kind: ['retirement', 'investment'].includes(a.subtype) ? 'value' : 'ledger', owed: a.kind === 'liability' })),
    ...list(db, 'assets').map((a): Item => ({ id: a.id, name: a.name, kind: 'value', owed: false })),
  ]
}

export const ledgerOn = (db: DB, accountId: string, date: string) => (list(db, 'txns') as Txn[])
  .filter((t) => !t.voided && t.date <= date)
  .reduce((n, t) => n + t.postings.reduce((m, p) => m + (p.accountId === accountId ? p.amount : 0), 0), 0)

/** Nothing is recorded in this account yet, so there is nothing to compare a balance with. */
export const unstarted = (db: DB, accountId: string) => !(list(db, 'txns') as Txn[]).some((t) => !t.voided && t.postings.some((p) => p.accountId === accountId))

const startOps = (accountId: string, amount: number, date: string): Op[] => !amount ? []
  : [{ c: 'txns', id: `open-${accountId}`, v: { id: `open-${accountId}`, date, description: 'Opening balance', postings: [{ accountId, amount }, { accountId: OPENING, amount: -amount }] } }]

const checks = (db: DB): Record<string, { date: string; balance: number }> => db.settings.get(CHECKS)?.value ?? {}

export function balanceOps(db: DB, entries: Entry[], date: string) {
  const items = new Map(balanceItems(db).map((i) => [i.id, i]))
  const ops: Op[] = []
  const results: { id: string; name: string; difference: number }[] = []
  const checked = { ...checks(db) }
  for (const e of entries) {
    const item = items.get(e.id)
    if (!item || e.amount === null) continue
    if (item.kind === 'value') {
      const id = `${e.id}|${date}`
      ops.push({ c: 'valuations', id, v: { holdings: [], ...db.valuations.get(id), id, targetId: e.id, date, value: e.amount } })
      continue
    }
    const balance = openingBalance(item.owed ? 'liability' : 'asset', e.amount, e.overdrawn)
    if (unstarted(db, e.id)) {
      ops.push(...startOps(e.id, balance, date))
      checked[e.id] = { date, balance }
      results.push({ id: e.id, name: item.name, difference: 0 })
      continue
    }
    const difference = balance - ledgerOn(db, e.id, date)
    results.push({ id: e.id, name: item.name, difference })
    checked[e.id] = { date, balance }
    if (e.adjust && Math.abs(difference) > TOLERANCE) {
      const id = `adjust-${e.id}-${date}`
      // A second adjustment on one day adds to the first.
      const amount = difference + ((db.txns.get(id) as Txn | undefined)?.postings[0].amount ?? 0)
      ops.push({ c: 'txns', id, v: { id, date, description: 'Balance adjustment', locked: true, postings: [{ accountId: e.id, amount }, { accountId: OPENING, amount: -amount }] } })
    }
  }
  if (results.length) ops.push({ c: 'settings', id: CHECKS, v: { ...db.settings.get(CHECKS), id: CHECKS, value: checked } })
  return { ops, results }
}

/** Statement checks the records still disagree with. */
export const differences = (db: DB) => Object.entries(checks(db)).flatMap(([id, c]) => {
  const account = db.accounts.get(id)
  const difference = c.balance - ledgerOn(db, id, c.date)
  return account && !account.closed && Math.abs(difference) > TOLERANCE ? [{ id, name: account.name as string, date: c.date, difference }] : []
})

/** An account's valuation or statement balance, signed like its entries (owed is negative). */
export function valuedBalance(a: any, id: string): { value: number; asOf: string } | null {
  const line = a.wealth.lines.find((l: any) => l.id === id && l.fromStatement)
  return line ? { value: line.group === 'debt' ? -line.value : line.value, asOf: line.asOf } : null
}
