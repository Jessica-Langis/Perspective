// Which review steps have something to do. A step with nothing is only listed.
import { addDays } from '../data/format.ts'
import { list, type DB } from '../data/model.ts'
import { differences } from './balances.ts'
import { coverage } from './documents.ts'
import { buildInsights } from './insights.ts'
import { sinceLast, uncategorised, type Kind } from './review.ts'
import { merchantKey } from './rules.ts'
import { unknownLoans } from './loans.ts'
import { changes, habitual, ledger, notable, period, upcomingCosts } from './spending.ts'
import { possibleTransfers, transferPairs } from './transfers.ts'

export const STEPS: Record<Kind, string[]> = {
  weekly: ['New entries', 'Name the unnamed', 'Transfers and duplicates', 'What moved', 'Bills coming'],
  monthly: ['Statements', 'Name the unnamed', 'Transfers and duplicates', 'Balances', 'Bills that changed', 'What changed', 'Coming up'],
}

/** Accounts not updated or checked this month. */
export function staleBalances(db: DB, a: any, today: string) {
  const checked: Record<string, { date: string }> = db.settings.get('balanceChecks')?.value ?? {}
  return a.wealth.lines.map((l: any) => ({ id: l.id as string, name: l.name as string, when: (l.asOf ?? checked[l.id]?.date ?? null) as string | null }))
    .filter((r: any) => r.when?.slice(0, 7) !== today.slice(0, 7)) as { id: string; name: string; when: string | null }[]
}

/** Charges that went up, each with the scheduled bill of the same name if there is one. */
export function raisedCharges(db: DB, a: any, today: string) {
  const bills = list(db, 'schedules').filter((s) => s.kind !== 'income')
  return buildInsights(db, a, today).filter((i) => i.id.startsWith('price-')).map((i) => {
    const charge = a.recurring.find((r: any) => `price-${merchantKey(r.name)}` === i.id)
    const bill = charge && bills.find((s) => merchantKey(s.name) === merchantKey(charge.name))
    return { insight: i, bill, amount: charge?.rows.at(-1).amount as number }
  })
}

export const doubles = (db: DB, a: any, today: string) => buildInsights(db, a, today).filter((i) => i.id.startsWith('dup-'))

/** This month against the same days before, only where the move is worth a look. */
export function moved(db: DB, a: any, today: string) {
  const l = ledger(db, a, today), p = period(l, l.current)
  return changes(l, p, 'category', habitual).filter(notable).slice(0, 4).map((c) => ({ ...c, label: p.label, against: p.againstLabel }))
}

/** Costs that do not come monthly, over the next year: what is held and what each month would need. */
export function irregular(db: DB, today: string) {
  const month = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))
  return upcomingCosts(db, today, 365).map((c) => {
    const left = Math.max(0, c.amount - (c.held ?? 0))
    return { ...c, left, perMonth: Math.ceil(left / Math.max(1, month(c.date) - month(today))) }
  })
}

export function stepsToDo(db: DB, a: any, today: string, kind: Kind): string[] {
  const has: Record<string, () => boolean> = {
    'New entries': () => sinceLast(db, today).txns.length > 0,
    'Name the unnamed': () => uncategorised(db).length > 0,
    'Bills coming': () => a.cash.events.some((e: any) => e.amount < 0 && e.date <= addDays(today, 14)),
    Statements: () => coverage(db, today).some((c) => c.missing.some((m) => m < today.slice(0, 7))),
    Balances: () => staleBalances(db, a, today).length > 0 || differences(db).length > 0,
    'Bills that changed': () => a.cash.duplicates.length > 0 || raisedCharges(db, a, today).some((c) => !c.bill || c.bill.amount !== c.amount),
    'What changed': () => true,
    'Transfers and duplicates': () => transferPairs(db).length + possibleTransfers(db).length + unknownLoans(db).length + doubles(db, a, today).length > 0,
    'What moved': () => moved(db, a, today).length > 0,
    'Coming up': () => irregular(db, today).length > 0,
  }
  return STEPS[kind].filter((s) => has[s]())
}
