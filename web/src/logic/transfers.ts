// Money moved between the household's own accounts, when each side arrived on its
// own statement. Nothing is linked or left out without being shown first.
import { dayGap } from '../data/format.ts'
import { list, TRANSFER, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, moneySide, MOVING } from './rules.ts'

const PAID = /payment|autopay|online pmt|thank you|e-?pay/i
const says = (t: Txn) => MOVING.test(t.description.toLowerCase()) || PAID.test(t.description)
/** Not yet decided by anyone: marked Transfer, unnamed, or a deposit taken for income. */
const open = (db: DB, t: Txn) => {
  const c = categorySide(db, t)
  return !t.voided && t.postings.length === 2 && !!c && (c.accountId === TRANSFER || (!t.locked && [UNCAT_OUT, 'pay'].includes(c.accountId)))
}

export type Pair = { out: Txn; in: Txn }

/** Entries that are clearly the two sides of one movement: each has exactly one possible partner. */
export function transferPairs(db: DB): Pair[] {
  const all = (list(db, 'txns') as Txn[]).filter((t) => open(db, t) && moneySide(db, t))
  const into = all.filter((t) => moneySide(db, t)!.amount > 0)
  const fits = (a: Txn, b: Txn) => {
    const x = moneySide(db, a)!, y = moneySide(db, b)!
    if (x.accountId === y.accountId || x.amount !== -y.amount || Math.abs(dayGap(a.date, b.date)) > 4) return false
    const marked = [a, b].filter((t) => categorySide(db, t)!.accountId === TRANSFER).length
    // Amount and date alone are never enough.
    return marked === 2 || (marked === 1 && says(a) && says(b)) || (marked === 0 && MOVING.test(a.description.toLowerCase()) && MOVING.test(b.description.toLowerCase()))
  }
  const out = all.filter((t) => moneySide(db, t)!.amount < 0)
  return out.flatMap((a) => {
    const found = into.filter((b) => fits(a, b))
    return found.length === 1 && out.filter((o) => fits(o, found[0])).length === 1 ? [{ out: a, in: found[0] }] : []
  })
}

/** One entry holding both accounts; the other is voided, not erased, and can be brought back. */
export function linkOps(db: DB, pairs: Pair[]): Op[] {
  return pairs.flatMap(({ out, in: into }): Op[] => {
    const a = moneySide(db, out)!, b = moneySide(db, into)!
    const prints = { ...out.prints, ...into.prints, ...(out.print ? { [a.accountId]: out.print } : {}), ...(into.print ? { [b.accountId]: into.print } : {}) }
    return [
      { c: 'txns', id: out.id, v: { ...out, prints, linked: { id: into.id, postings: out.postings }, postings: [a, { accountId: b.accountId, amount: b.amount }] } },
      { c: 'txns', id: into.id, v: { ...into, voided: true, linkedInto: out.id } },
    ]
  })
}

/** Worded like a transfer, not matched and not yet confirmed: counted until someone says. */
export function possibleTransfers(db: DB): Txn[] {
  const paired = new Set(transferPairs(db).flatMap((p) => [p.out.id, p.in.id]))
  return (list(db, 'txns') as Txn[])
    .filter((t) => !t.locked && !paired.has(t.id) && open(db, t) && categorySide(db, t)!.accountId !== TRANSFER && MOVING.test(t.description.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date))
}

/** The owner's answer is remembered: the entry is not asked about again. */
export function answerOps(db: DB, txns: Txn[], isTransfer: boolean): Op[] {
  return txns.map((t) => {
    const side = categorySide(db, t)
    return { c: 'txns', id: t.id, v: { ...t, locked: true, postings: isTransfer ? t.postings.map((p) => (p === side ? { ...p, accountId: TRANSFER } : p)) : t.postings } }
  })
}
