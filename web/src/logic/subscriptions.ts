// Repeating charges that are a choice and what they cost, read from recorded
// entries only.
import { addDays, dayGap } from '../data/format.ts'
import { setting, type DB, type Op } from '../data/model.ts'
import { facts } from './analytics.ts'
import { merchantKey } from './rules.ts'

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
const CADENCES: [Cadence, number, number, number][] = [['weekly', 6, 8, 52], ['monthly', 26, 35, 12], ['quarterly', 80, 100, 4], ['yearly', 350, 380, 1]]
export type Subscription = {
  id: string; name: string; category: string; cadence: Cadence | null
  /** The latest charge, and what a year of it comes to; zero until a second charge shows how often. */
  amount: number; yearly: number
  first: string; last: string; txnIds: string[]
  /** The steady price before the latest change, if it went up. */
  was: number | null
  isNew: boolean; stopped: boolean
  /** When a yearly or quarterly one is likely to charge again. */
  next: string | null
  /** The household's answer: 'yes' it is one, 'no' it is not. */
  mark?: 'yes' | 'no'
}
const MARKS = 'subscription-marks'
export const markOps = (db: DB, id: string, mark: 'yes' | 'no' | null): Op[] => {
  const value = { ...setting<Record<string, string>>(db, MARKS, {}) }
  if (mark) value[id] = mark
  else delete value[id]
  return [{ c: 'settings', id: MARKS, v: { ...db.settings.get(MARKS), id: MARKS, value } }]
}

const NOT_CHOICES = new Set(['housing', 'taxes', 'children', 'student-loans', 'transport'])

type Charge = { txnId: string; date: string; amount: number }
function cadenceOf(charges: Charge[], certain: boolean): (typeof CADENCES)[number] | null {
  if (charges.length < 2) return null
  const gaps = charges.slice(1).map((c, i) => dayGap(charges[i].date, c.date))
  const middle = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
  const found = CADENCES.find(([, low, high]) => middle >= low && middle <= high)
  if (!found || gaps.filter((g) => g >= found[1] && g <= found[2]).length * 5 < gaps.length * 3) return null
  // Without the category to go on, it takes three charges (two a year apart) and nothing as frequent as weekly.
  if (!certain && (found[0] === 'weekly' || charges.length < (found[0] === 'yearly' ? 2 : 3))) return null
  return found
}
/** A price that holds, allowing one step at a time, rather than shopping that varies. */
const steady = (charges: Charge[]) => charges.slice(1).filter((c, i) => c.amount !== charges[i].amount && Math.abs(c.amount - charges[i].amount) * 50 > charges[i].amount).length <= Math.max(1, Math.floor(charges.length / 4))
  && charges.every((c) => c.amount * 2 > charges.at(-1)!.amount && c.amount < charges.at(-1)!.amount * 2)

export function subscriptions(db: DB, today: string): Subscription[] {
  const groups = new Map<string, { name: string; category: string; categoryId: string; charges: Map<string, Charge> }>()
  for (const r of facts(db, merchantKey)) {
    if (r.flow !== 'Spending' || r.amount <= 0 || r.date > today || NOT_CHOICES.has(r.categoryId)) continue
    if (r.necessity === 'essential' && r.categoryId !== 'subscriptions') continue
    const key = merchantKey(r.merchant)
    if (!key) continue
    const g = groups.get(key) ?? groups.set(key, { name: r.merchant, category: r.category, categoryId: r.categoryId, charges: new Map() }).get(key)!
    const c = g.charges.get(r.txnId)
    g.charges.set(r.txnId, { txnId: r.txnId, date: r.date, amount: (c?.amount ?? 0) + r.amount })
  }
  const ends = new Map<string, string>()
  const held = (id: string) => db.txns.get(id)?.postings.find((p: any) => ['asset', 'liability'].includes(db.accounts.get(p.accountId)?.kind))?.accountId as string
  for (const t of db.txns.values()) {
    if (t.voided || t.date > today) continue
    const id = held(t.id)
    if (id && t.date > (ends.get(id) ?? '')) ends.set(id, t.date)
  }
  const recordedTo = (txnId: string) => ends.get(held(txnId)) ?? today
  const out: Subscription[] = []
  for (const [key, g] of groups) {
    const all = [...g.charges.values()].sort((a, b) => a.date.localeCompare(b.date))
    const certain = g.categoryId === 'subscriptions'
    const whole = cadenceOf(all, certain) && steady(all)
    // One payee can bill several things: told apart by price when the whole does not repeat.
    const parts: [string, Charge[]][] = []
    if (whole || all.length < 2) parts.push([key, all])
    else {
      const byPrice = [...all].sort((a, b) => a.amount - b.amount)
      let part: Charge[] = []
      for (const c of byPrice) {
        if (part.length && c.amount * 10 > part.at(-1)!.amount * 11) { parts.push(['', part]); part = [] }
        part.push(c)
      }
      parts.push(['', part])
      for (const p of parts) { p[1].sort((a, b) => a.date.localeCompare(b.date)); p[0] = `${key} ${p[1][0].amount}` }
    }
    for (const [id, charges] of parts) {
      const found = cadenceOf(charges, certain)
      if (found ? !steady(charges) : !certain) continue
      const last = charges.at(-1)!
      const earlier = [...charges].reverse().find((c) => c.amount !== last.amount)
      const since = charges.filter((c) => c.amount === last.amount).length
      const mark = setting<Record<string, 'yes' | 'no'>>(db, MARKS, {})[id]
      out.push({
        mark, next: found && (found[0] === 'yearly' || found[0] === 'quarterly') ? addDays(last.date, found[0] === 'yearly' ? 365 : 91) : null,
        id, name: g.name, category: g.category, cadence: found?.[0] ?? null, amount: last.amount, yearly: found ? last.amount * found[3] : 0,
        first: charges[0].date, last: last.date, txnIds: charges.map((c) => c.txnId),
        was: earlier && since <= 3 && last.amount - earlier.amount >= Math.max(50, earlier.amount * 0.03) ? earlier.amount : null,
        // New only when the records reach well back before its first charge.
        isNew: !!found && dayGap(charges[0].date, today) <= 100 && [...groups.values()].some((x) => [...x.charges.values()].some((c) => dayGap(c.date, charges[0].date) >= 60)),
        // Judged only as far as the records reach: old statements do not mean cancelled.
        stopped: dayGap(last.date, recordedTo(last.txnId)) > (found ? found[2] * 1.5 : 45),
      })
    }
  }
  return out.sort((a, b) => b.yearly - a.yearly || a.name.localeCompare(b.name))
}

/** One the household wrote down, because the bank line hides it (billed through Amazon, say).
 * It is listed and totalled here only, never added to spending. */
export type Listed = { id: string; name: string; amount: number; cadence: Cadence; via?: string }
const KEY = 'listed-subscriptions'
const YEAR = Object.fromEntries(CADENCES.map(([name, , , n]) => [name, n])) as Record<Cadence, number>

export const listed = (db: DB) => setting<Listed[]>(db, KEY, [])
export const listedYearly = (x: Listed) => x.amount * YEAR[x.cadence]

/** Adds or changes one; with `remove`, takes it off the list. */
export function listOps(db: DB, item: Listed, remove = false): Op[] {
  if (!remove && !item.name.trim()) throw new Error('Give it a name.')
  if (!remove && !(item.amount > 0)) throw new Error('Enter what it costs.')
  const rest = listed(db).filter((x) => x.id !== item.id)
  const value = remove ? rest : [...rest, { ...item, name: item.name.trim() }]
  return [{ c: 'settings', id: KEY, v: { ...db.settings.get(KEY), id: KEY, value } }]
}

/** Being paid for now: repeating and not stopped. */
export const running = (s: Subscription) => !!s.cadence && !s.stopped && s.mark !== 'no'

/** A listed one the bank entries already pay for: by name and price, or inside a
 * bigger charge from whoever bills it. Either way it is not added a second time. */
export function within(x: Listed, live: Subscription[]): { how: 'same' | 'bundled'; name: string } | null {
  const has = (s: Subscription, word: string) => s.name.toLowerCase().includes(word.trim().toLowerCase())
  const same = live.find((s) => s.amount === x.amount && has(s, x.name))
  if (same) return { how: 'same', name: same.name }
  const bundle = x.via?.trim() ? live.find((s) => has(s, x.via!) && s.amount >= x.amount && s.cadence === x.cadence) : undefined
  return bundle ? { how: 'bundled', name: bundle.name } : null
}

export function summary(all: Subscription[], mine: Listed[] = []) {
  const live = all.filter(running)
  const added = mine.filter((x) => !within(x, live))
  const yearly = live.reduce((n, s) => n + s.yearly, 0) + added.reduce((n, x) => n + listedYearly(x), 0)
  const names = [...live.map((s) => ({ name: s.name, yearly: s.yearly })), ...added.map((x) => ({ name: x.name, yearly: listedYearly(x) }))]
    .sort((a, b) => b.yearly - a.yearly).map((x) => x.name)
  return { live, yearly, monthly: Math.round(yearly / 12), count: names.length, names }
}
