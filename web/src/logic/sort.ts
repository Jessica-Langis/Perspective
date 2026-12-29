// Unnamed entries gathered by payee, so each is named once.
import { list, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, merchantKey, moneySide } from './rules.ts'
import { uncategorised } from './review.ts'
import { safeId } from './insights.ts'

export type Group = { id: string; name: string; key: string; way: 'in' | 'out'; txns: Txn[]; total: number; guess: string }

export function sortGroups(db: DB): Group[] {
  const employers = list(db, 'jobs').map((j) => merchantKey(String(j.employer))).filter(Boolean)
  const by = new Map<string, Group>()
  for (const t of uncategorised(db)) {
    const amount = moneySide(db, t)?.amount ?? 0
    const way = amount > 0 ? 'in' : 'out'
    const key = merchantKey(t.description)
    const id = `${way}|${key || t.id}`
    // A deposit naming an employer is offered as pay; nothing changes until saved.
    const g = by.get(id) ?? { id, name: t.description, key, way, txns: [], total: 0, guess: way === 'in' && employers.some((e) => key.includes(e)) ? 'pay' : '' }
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
