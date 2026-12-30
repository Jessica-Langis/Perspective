// Unnamed entries gathered by payee, so each is named once.
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, merchantKey, moneySide, suggest } from './rules.ts'
import { uncategorised } from './review.ts'
import { safeId } from './insights.ts'

export type Group = { id: string; name: string; key: string; way: 'in' | 'out'; txns: Txn[]; total: number; guess: string }

/** The category an unnamed entry clearly belongs to, or '' to leave it for a person. */
export function autoCategory(db: DB, t: Txn): string {
  const amount = moneySide(db, t)?.amount ?? 0
  const text = t.description.toLowerCase(), key = merchantKey(t.description)
  const found = suggest(db, t).categoryId
  const id = found !== UNCAT_IN && found !== UNCAT_OUT ? found
    : /\b(transfer|xfer)\b.*\b(sav|savings|chk|checking)\b/.test(text) ? 'transfer'
    : amount <= 0 ? ''
    : list(db, 'jobs').map((j) => merchantKey(String(j.employer))).some((e) => e && key.includes(e)) ? 'pay'
    : /\b(interest|dividend)/.test(text) ? 'interest-income' : ''
  const target = db.accounts.get(id)
  return target && !target.closed ? id : ''
}

export function autoSortOps(db: DB): Op[] {
  return uncategorised(db).flatMap((t): Op[] => {
    const categoryId = autoCategory(db, t), side = categorySide(db, t)
    // Not marked as set by hand, so a later correction or rule can still move it.
    return categoryId && side ? [{ c: 'txns', id: t.id, v: { ...t, postings: t.postings.map((p) => (p === side ? { ...p, accountId: categoryId } : p)) } }] : []
  })
}

export function sortGroups(db: DB): Group[] {
  const by = new Map<string, Group>()
  for (const t of uncategorised(db)) {
    const amount = moneySide(db, t)?.amount ?? 0
    const way = amount > 0 ? 'in' : 'out'
    const key = merchantKey(t.description)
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
