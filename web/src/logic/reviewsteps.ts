// Which review steps have something to do. A step with nothing is only listed.
import { addDays } from '../data/format.ts'
import { list, type DB } from '../data/model.ts'
import { differences } from './balances.ts'
import { coverage } from './documents.ts'
import { buildInsights } from './insights.ts'
import { sinceLast, uncategorised, type Kind } from './review.ts'
import { merchantKey } from './rules.ts'

export const STEPS: Record<Kind, string[]> = {
  weekly: ['New entries', 'Name the unnamed', 'Bills coming'],
  monthly: ['Statements', 'Name the unnamed', 'Balances', 'Bills that changed', 'What changed'],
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

export function stepsToDo(db: DB, a: any, today: string, kind: Kind): string[] {
  const has: Record<string, () => boolean> = {
    'New entries': () => sinceLast(db, today).txns.length > 0,
    'Name the unnamed': () => uncategorised(db).length > 0,
    'Bills coming': () => a.cash.events.some((e: any) => e.amount < 0 && e.date <= addDays(today, 14)),
    Statements: () => coverage(db, today).some((c) => c.missing.some((m) => m < today.slice(0, 7))),
    Balances: () => staleBalances(db, a, today).length > 0 || differences(db).length > 0,
    'Bills that changed': () => a.cash.duplicates.length > 0 || raisedCharges(db, a, today).some((c) => !c.bill || c.bill.amount !== c.amount),
    'What changed': () => true,
  }
  return STEPS[kind].filter((s) => has[s]())
}
