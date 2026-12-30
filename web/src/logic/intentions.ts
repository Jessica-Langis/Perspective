// Changes the household has said it wants to make, and whether they are holding.
// Only the choice and its starting month are stored; progress is read from the
// records. A target, where one is wanted, is an ordinary monthly target.
import { addMonths, money, monthName, pct } from '../data/format.ts'
import { setting, type DB, type Op } from '../data/model.ts'
import { average, habitual, monthsText, pick, type Ledger } from './spending.ts'

export type IntentionKind = 'category' | 'recurring' | 'retain' | 'primary'
export type Intention = { id: string; kind: IntentionKind; category?: string; since: string }
export const intentions = (db: DB): Intention[] => setting<Intention[]>(db, 'intentions', [])

const saveOps = (db: DB, value: Intention[]): Op[] => [{ c: 'settings', id: 'intentions', v: { ...db.settings.get('intentions'), id: 'intentions', value } }]
export const trackOps = (db: DB, kind: IntentionKind, since: string, category?: string): Op[] => {
  const id = category ? `${kind}-${category}` : kind
  return saveOps(db, [...intentions(db).filter((i) => i.id !== id), { id, kind, category, since }])
}
export const stopOps = (db: DB, id: string): Op[] => saveOps(db, intentions(db).filter((i) => i.id !== id))

export function intentionTitle(db: DB, i: Intention) {
  return i.kind === 'category' ? `Spend less on ${db.accounts.get(i.category ?? '')?.name ?? 'a category'}`
    : i.kind === 'recurring' ? 'Reduce recurring extras'
      : i.kind === 'retain' ? 'Keep more of our income'
        : 'Cover ordinary spending from regular income'
}

export type Progress = {
  intention: Intention; title: string; status: 'sustained' | 'improving' | 'notYet' | 'slipping' | 'waiting'
  summary: string; baseline: string; recent: string; months: { month: string; value: number; met: boolean }[]
}

export function progress(l: Ledger, i: Intention): Progress {
  const lower = i.kind === 'category' || i.kind === 'recurring'
  const value = (month: string): number | null => {
    if (i.kind === 'category') return pick(l, month).filter((r) => r.categoryId === i.category && habitual(r)).reduce((n, r) => n + r.amount, 0)
    if (i.kind === 'recurring') return pick(l, month).filter((r) => r.cls === 'recurring').reduce((n, r) => n + r.amount, 0)
    const t = l.totals(month)
    if (i.kind === 'retain') return t.income > 0 ? Math.round(((t.income - t.spending) * 10000) / t.income) : null
    const outgo = t.ordinary
    return outgo > 0 ? Math.round((t.primary * 10000) / outgo) : null
  }
  const show = (v: number) => (lower ? money(v) : pct(v))
  const earlier = l.before(i.since, 3)
  const base = earlier.map(value).filter((v): v is number => v !== null)
  const title = intentionTitle(l.db, i)
  const empty = { intention: i, title, months: [], recent: '' }
  if (!base.length) return { ...empty, status: 'waiting', baseline: '', summary: 'There is no complete month before it started to compare with.' }
  const start = average(base)
  // Covering from regular income is met at 100%, whatever it was before.
  const met = (v: number) => (i.kind === 'primary' ? v >= 10000 : lower ? v < start : v > start)
  const months = l.complete.filter((m) => m >= i.since && m < l.current).flatMap((month) => { const v = value(month); return v === null ? [] : [{ month, value: v, met: met(v) }] })
  const baseline = `${show(start)} a month, ${monthsText(earlier)}`
  if (!months.length) return { ...empty, status: 'waiting', baseline, summary: `Measured from the first complete month after ${monthName(addMonths(i.since, -1))}.` }
  const last = months.slice(-2)
  const status = last.length === 2 && last.every((m) => m.met) ? 'sustained' : last.at(-1)!.met ? 'improving' : months.some((m) => m.met) ? 'slipping' : 'notYet'
  const recent = `${show(months.at(-1)!.value)} in ${monthName(months.at(-1)!.month)}`
  const summary = { sustained: `Held for the last two complete months: ${recent}.`, improving: `Better in the latest month: ${recent}. One month is not yet a habit.`,
    slipping: `It was better before, but not in the latest month: ${recent}.`, notYet: `No change yet: ${recent}.`, waiting: '' }[status]
  return { intention: i, title, status, summary: summary + (lower ? held(months, start) + offset(l, i, earlier) : ''), baseline, recent, months }
}

/** How long the reduction has run, in observed months only. */
function held(months: Progress['months'], start: number) {
  let n = 0
  while (n < months.length && months[months.length - 1 - n].met) n++
  return n < 2 ? '' : ` About ${money(start - average(months.slice(-n).map((m) => m.value)))} a month below the earlier average for ${n} months.`
}

/** Whether other everyday spending rose while this fell, over the latest complete month. */
function offset(l: Ledger, i: Intention, earlier: string[]) {
  const last = l.complete.filter((m) => m >= i.since && m < l.current).at(-1)
  if (!last || !earlier.length) return ''
  const mine = (r: { categoryId: string; cls: string }) => (i.kind === 'category' ? r.categoryId === i.category : r.cls === 'recurring')
  const sum = (month: string, own: boolean) => pick(l, month).filter((r) => habitual(r) && mine(r) === own).reduce((n, r) => n + r.amount, 0)
  const saved = average(earlier.map((m) => sum(m, true))) - sum(last, true)
  const rose = sum(last, false) - average(earlier.map((m) => sum(m, false)))
  if (saved <= 0 || rose < 5000 || rose * 2 < saved) return ''
  return ` Other everyday spending was ${money(rose)} higher in ${monthName(last)}, so ${rose >= saved ? 'the total did not fall' : 'only part of this reached the total'}.`
}

export const sinceMonth = (l: Ledger) => (l.state(l.current).state === 'current' && Number(l.today.slice(8)) <= 7 ? l.current : addMonths(l.current, 1))
