// Bank entries that pay a card or loan. The part that pays the debt is a transfer,
// so the balance falls and it is not counted as spending a second time.
import { addDays, dayGap } from '../data/format.ts'
import { list, OPENING, UNCAT_IN, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { safeId } from './insights.ts'
import { keyOf, textOf, moneySide, preview, historyOps, type Rule } from './rules.ts'

type Posting = Txn['postings'][number]
export type Payment = { postings: Posting[]; principal: number; interest: number; escrow: number }

const PAYS = /payment|pmt|\bpay\b|loan|mortgage|mtg|card|crd|epay|autopay|transfer/i

export const owedOn = (db: DB, debtId: string) =>
  -(list(db, 'txns') as Txn[]).filter((t) => !t.voided).flatMap((t) => t.postings)
    .filter((p) => p.accountId === debtId).reduce((n, p) => n + p.amount, 0)

export const debtsOwed = (db: DB) =>
  list(db, 'accounts').filter((a) => a.kind === 'liability' && !a.closed && owedOn(db, a.id) > 0)

const kind = (db: DB, p: Posting) => db.accounts.get(p.accountId)?.kind

/** The debt this money out of a bank account pays, only when exactly one fits. */
export function debtFor(db: DB, sourceId: string, amount: number, date: string, description: string, memo?: string): string | null {
  if (amount >= 0 || db.accounts.get(sourceId)?.kind !== 'asset') return null
  const debts = debtsOwed(db).map((a) => a.id as string)
  const only = (ids: string[]) => ([...new Set(ids)].length === 1 ? ids[0] : null)

  // The same payee paid a debt before.
  const key = keyOf({ description, memo })
  const before = !key ? [] : (list(db, 'txns') as Txn[])
    .filter((t) => !t.voided && keyOf(t) === key)
    .flatMap((t) => (t.postings.some((p) => kind(db, p) === 'asset') ? t.postings.filter((p) => p.amount > 0 && debts.includes(p.accountId)) : [])
      .map((p) => ({ id: p.accountId, size: -(t.postings.find((q) => kind(db, q) === 'asset')!.amount) })))
  if (before.length) return only(before.map((b) => b.id)) ?? only(before.filter((b) => b.size === -amount).map((b) => b.id))

  if (!PAYS.test(description)) return null
  // Else the exact amount the debt asks for, near the day it is due.
  const near = (day: number) => {
    const apart = Math.abs(Number(date.slice(8)) - day)
    return Math.min(apart, 31 - apart) <= 5
  }
  return only(debts.filter((id) => {
    const terms = db.debtTerms.get(id)
    const scheduled = list(db, 'schedules').some((s) => s.kind === 'payment' && s.liabilityId === id && s.amount === -amount &&
      (s.every !== 'month' || near(Number(String(s.firstDate).slice(8)))))
    return scheduled || (!!terms && ((terms.minimum === -amount && terms.dueDay > 0 && near(terms.dueDay)) ||
      (terms.statementBalance === -amount && !!terms.statementDue && Math.abs(dayGap(date, terms.statementDue)) <= 10)))
  }))
}

/**
 * The other side of a debt payment. A loan payment also carries interest and
 * escrow, which are spending; the interest is estimated from the rate.
 */
export function payment(db: DB, debtId: string, amount: number, owed = owedOn(db, debtId)): Payment {
  const paid = -amount
  const loan = db.accounts.get(debtId)?.subtype === 'loan'
  const terms = db.debtTerms.get(debtId)
  let interest = loan && terms?.aprBp ? Math.min(paid, Math.round((Math.max(owed, 0) * terms.aprBp) / 120000)) : 0
  const escrow = loan ? Math.min(paid - interest, terms?.escrow ?? 0) : 0
  let principal = paid - interest - escrow
  // More than is owed cannot come off the loan.
  if (loan && principal > Math.max(owed, 0)) { interest += principal - Math.max(owed, 0); principal = Math.max(owed, 0) }
  const scheduled = list(db, 'schedules').find((s) => s.kind === 'payment' && s.liabilityId === debtId)?.categoryId
  const escrowTo = db.accounts.get(scheduled)?.kind === 'expense' ? scheduled : 'housing'
  return {
    principal, interest, escrow,
    postings: [
      { accountId: debtId, amount: principal },
      { accountId: 'taxes', amount: interest },
      { accountId: escrowTo, amount: escrow },
    ].filter((p) => p.amount !== 0),
  }
}

/**
 * A payment dated on or before the debt's entered balance is already inside it:
 * the balance moves back before the payment, so it is not taken off twice.
 */
export function openingMoves(db: DB, paid: { debtId: string; date: string; principal: number }[]): { op: Op; before: Txn }[] {
  return [...new Set(paid.map((p) => p.debtId))].flatMap((debtId) => {
    const opening = db.txns.get(`open-${debtId}`) as Txn | undefined
    if (!opening || opening.voided) return []
    const older = paid.filter((p) => p.debtId === debtId && p.date <= opening.date && p.principal > 0)
    if (!older.length) return []
    const held = opening.postings.find((p) => p.accountId === debtId)!.amount
    const next = held - older.reduce((n, p) => n + p.principal, 0)
    const date = addDays(older.map((p) => p.date).sort()[0], -1)
    return [{ before: opening, op: { c: 'txns', id: opening.id, v: { ...opening, date, postings: [{ accountId: debtId, amount: next }, { accountId: OPENING, amount: -next }] } } as Op }]
  })
}

/** These entries, each recorded as a payment to the loan or card. */
export function payOps(db: DB, txns: Txn[], debtId: string): Op[] {
  let owed = owedOn(db, debtId)
  const paid: { debtId: string; date: string; principal: number }[] = []
  const ops: Op[] = [...txns].sort((a, b) => a.date.localeCompare(b.date)).flatMap((t): Op[] => {
    const side = t.postings.find((p) => kind(db, p) === 'asset' && p.amount < 0)
    if (!side || t.postings.length !== 2 || t.postings.some((p) => p.accountId === debtId)) return []
    // With no balance on record there is nothing to work interest out from: all of it goes to the loan.
    const pay = owed > 0 ? payment(db, debtId, side.amount, owed) : { principal: -side.amount, postings: [{ accountId: debtId, amount: -side.amount }] }
    owed -= pay.principal
    paid.push({ debtId, date: t.date, principal: pay.principal })
    return [{ c: 'txns', id: t.id, v: { ...t, locked: true, postings: [side, ...pay.postings] } }]
  })
  return [...ops, ...openingMoves(db, paid).map((m) => m.op)]
}

/** A rule applied to what is already recorded, whether it names a category or a debt. */
export const ruleOps = (db: DB, r: Rule): Op[] =>
  db.accounts.get(r.categoryId ?? '')?.kind === 'liability' ? payOps(db, preview(db, r).map((x) => x.before), r.categoryId!) : historyOps(db, r)

const exact = (t: Txn) => textOf(t).toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim()

/**
 * A two-sided entry turned round, for one recorded as money in that was money out
 * or the reverse. Income and uncategorized spending swap with the direction.
 * Splits and receipts are left alone.
 */
export function turned(db: DB, t: Txn): Txn | null {
  const side = moneySide(db, t)
  if (!side || t.postings.length !== 2 || t.postings.some((p) => p.items?.length)) return null
  const out = side.amount > 0
  return { ...t, incomeClass: '', postings: t.postings.map((p) => {
    const a = db.accounts.get(p.accountId)
    const accountId = p === side ? p.accountId : out && a?.kind === 'income' ? UNCAT_OUT : !out && p.accountId === UNCAT_OUT ? UNCAT_IN : p.accountId
    return { ...p, accountId, amount: -p.amount }
  }) }
}

/** Every other entry from the same account with this exact amount and bank wording, either direction, set by hand or not. */
export function sameEntries(db: DB, t: Txn): Txn[] {
  const side = moneySide(db, t)!
  return (list(db, 'txns') as Txn[]).filter((o) => o.id !== t.id && !o.voided && exact(o) === exact(t) &&
    o.postings.some((p) => p.accountId === side.accountId && Math.abs(p.amount) === Math.abs(side.amount)))
}

/** The rule that files later ones the same way. */
export function sameRule(db: DB, t: Txn, debtId: string): Rule {
  const side = moneySide(db, t)!, contains = exact(t), size = Math.abs(side.amount)
  return { id: safeId(`r-${contains}-${side.accountId}-${size}`), contains, categoryId: debtId, priority: 2, enabled: true, source: 'learned', accountId: side.accountId, min: size, max: size }
}
