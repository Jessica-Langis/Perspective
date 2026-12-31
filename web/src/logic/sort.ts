// Unnamed entries gathered by payee, so each is named once.
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, keyOf, moneySide, PERSON, suggest } from './rules.ts'
import { uncategorised } from './review.ts'
import { payOps } from './debtpay.ts'
import { safeId } from './insights.ts'

export type Group = { id: string; name: string; key: string; way: 'in' | 'out'; txns: Txn[]; total: number; guess: string }

/** The category an unnamed entry clearly belongs to, or '' to leave it for a person. */
/** Words that say how money moved, not who it went to. */
const VAGUE = new Set(['the', 'paypal', 'venmo', 'zelle', 'check', 'payment', 'online', 'transfer', 'purchase', 'withdrawal', 'point', 'sale', 'square'])

/** Where every other entry from a payee beginning the same way went: a store in another town. */
function sameName(db: DB, key: string) {
  // Two words must agree when there are two: "Harbor Vet" is not "Harbor Books".
  const start = (k: string) => k.split(' ').slice(0, 2).join(' ')
  const first = key.split(' ')[0]
  if (first.length < 4 || VAGUE.has(first)) return ''
  const seen: string[] = []
  for (const t of list(db, 'txns') as Txn[]) {
    if (t.voided || start(keyOf(t)) !== start(key)) continue
    const id = categorySide(db, t)?.accountId
    if (id && id !== UNCAT_IN && id !== UNCAT_OUT && (categorySide(db, t)!.amount > 0)) seen.push(id)
  }
  return seen.length >= 2 && seen.every((x) => x === seen[0]) ? seen[0] : ''
}

export function autoCategory(db: DB, t: Txn): string {
  const amount = moneySide(db, t)?.amount ?? 0
  const found = suggest(db, t).categoryId
  // Money in that nothing else claims is income; money out that nothing claims is left.
  const id = found !== UNCAT_IN && found !== UNCAT_OUT ? found : amount > 0 ? 'pay' : PERSON.test(t.description.toLowerCase()) ? '' : sameName(db, keyOf(t))
  const target = db.accounts.get(id)
  return target && !target.closed ? id : ''
}

export function autoSortOps(db: DB): Op[] {
  const debts = new Map<string, Txn[]>()
  const ops = uncategorised(db).flatMap((t): Op[] => {
    const categoryId = autoCategory(db, t), side = categorySide(db, t)
    // A rule for a loan records a payment to it, not a category.
    if (db.accounts.get(categoryId)?.kind === 'liability') {
      if ((moneySide(db, t)?.amount ?? 0) < 0) (debts.get(categoryId) ?? debts.set(categoryId, []).get(categoryId)!).push(t)
      return []
    }
    // Not marked as set by hand, so a later correction or rule can still move it.
    return categoryId && side ? [{ c: 'txns', id: t.id, v: { ...t, postings: t.postings.map((p) => (p === side ? { ...p, accountId: categoryId } : p)) } }] : []
  })
  return [...ops, ...[...debts].flatMap(([id, txns]) => payOps(db, txns, id))]
}

export function sortGroups(db: DB): Group[] {
  const by = new Map<string, Group>()
  for (const t of uncategorised(db)) {
    const amount = moneySide(db, t)?.amount ?? 0
    const way = amount > 0 ? 'in' : 'out'
    const key = keyOf(t)
    const id = `${way}|${key || t.id}`
    // The likely category is offered; nothing changes until saved.
    const g = by.get(id) ?? { id, name: t.description, key, way, txns: [], total: 0, guess: autoCategory(db, t) }
    g.txns.push(t)
    g.total += Math.abs(amount)
    by.set(id, g)
  }
  return [...by.values()].sort((a, b) => b.total - a.total)
}

export function sortOps(db: DB, groups: Group[], picked: Record<string, string>, remember: boolean): Op[] {
  return groups.flatMap((g): Op[] => {
    const categoryId = picked[g.id]
    if (!categoryId) return []
    const changes: Op[] = g.txns.flatMap((old): Op[] => {
      const t = db.txns.get(old.id) as Txn | undefined, side = t && categorySide(db, t)
      return t && side ? [{ c: 'txns', id: t.id, v: { ...t, locked: true, postings: t.postings.map((p) => (p === side ? { ...p, accountId: categoryId } : p)) } }] : []
    })
    if (remember && g.key) {
      const id = safeId(`r-${g.key}`)
      changes.push({ c: 'rules', id, v: { id, contains: g.key, categoryId, priority: 1, enabled: true, source: 'learned' } })
    }
    return changes
  })
}
