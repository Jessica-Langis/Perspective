// Rules for what gets saved when something is typed or corrected.
import { list, type Collection, type DB, type Op, type Rec } from '../data/model.ts'
import { money } from '../data/format.ts'

/** Phone keypads have no minus key, so the direction is chosen instead. */
export const signedAmount = (direction: string, amount: number) => (direction === 'in' ? Math.abs(amount) : -Math.abs(amount))

/** Saving a record whose key follows its date moves it; it never leaves a copy. */
export function saveOps(db: DB, collection: Collection, old: Rec, next: Rec): Op[] {
  const { _rev, ...record } = next
  if (old.id === record.id || !db[collection].has(old.id)) return [{ c: collection, id: record.id, v: record as Rec }]
  if (db[collection].has(record.id)) throw new Error('There is already an entry for that date. Open that one instead.')
  return [{ c: collection, id: old.id, v: null }, { c: collection, id: record.id, v: record as Rec }]
}

/** `opened` is the revision the form was filled from; absent for a new record. */
export function assertUnchanged(db: DB, collection: Collection, id: string, opened: number | undefined) {
  if (opened !== undefined && db[collection].get(id)?._rev !== opened) throw new Error('This was changed while you had it open. Close it and open it again to see the latest.')
}

/** The engine's figure for a tax year some job has no paystub in yet. */
export function provisionalTax(tax: any): { estimate: number; atMost: number; note: string } | null {
  if (tax.balance !== null || !tax.provisional) return null
  const { estimate, atMost, jobs } = tax.provisional
  return { estimate, atMost, note: `Provisional: no paystub yet for ${jobs.join(', ')}, so a matching share of tax is assumed withheld. If none is, up to ${money(atMost)}.` }
}

/** Zeros that may have been blanks before blank stopped meaning zero. */
export function zeroChecks(db: DB): string[] {
  const rates = list(db, 'debtTerms').filter((t) => t.aprBp === 0 && !t.payInFull).map((t) => `${db.accounts.get(t.accountId)?.name ?? 'A debt'} is recorded at a 0% interest rate`)
  const targets = list(db, 'buckets').filter((b) => b.target === 0).map((b) => `${b.name} has a target of $0`)
  return [...rates, ...targets]
}
