// The one-time move to the shorter category list. Nothing is deleted except
// monthly targets that are added into the category that remains.
import { list, setting, type DB, type Op, type Rec, type Txn } from '../data/model.ts'

export const MERGED: Record<string, string> = { home: 'housing', clothing: 'shopping', gifts: 'shopping', travel: 'entertainment', interest: 'taxes' }
const FLAG = 'merged-categories'

export function mergeOps(db: DB): Op[] {
  const old = Object.keys(MERGED).filter((id) => db.accounts.has(id) && !db.accounts.get(id)!.closed && db.accounts.has(MERGED[id]))
  if (!old.length || setting(db, FLAG, false)) return []
  const to = (id: string) => (old.includes(id) ? MERGED[id] : id)
  const ops: Op[] = []

  for (const t of list(db, 'txns') as Txn[])
    if (t.postings.some((p) => old.includes(p.accountId))) ops.push({ c: 'txns', id: t.id, v: { ...t, postings: t.postings.map((p) => ({ ...p, accountId: to(p.accountId) })) } })
  for (const c of ['rules', 'planned', 'schedules'] as const)
    for (const r of list(db, c)) if (old.includes(r.categoryId)) ops.push({ c, id: r.id, v: { ...r, categoryId: to(r.categoryId) } })

  // A target holds from its month on, so each month either side changes needs the sum.
  const targets = list(db, 'targets')
  const at = (category: string, month: string) => targets.filter((t) => t.categoryId === category && t.fromMonth <= month).sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0]
  for (const into of new Set(old.map((id) => MERGED[id]))) {
    const parts = [into, ...old.filter((id) => MERGED[id] === into)]
    const theirs = targets.filter((t) => parts.includes(t.categoryId))
    if (!theirs.some((t) => t.categoryId !== into)) continue
    for (const month of new Set(theirs.map((t) => t.fromMonth as string))) {
      const found = parts.map((p) => at(p, month)).filter(Boolean) as Rec[]
      const id = `${into}|${month}`
      ops.push({ c: 'targets', id, v: { ...db.targets.get(id), strict: found[0].strict, carryover: found[0].carryover, id, categoryId: into, fromMonth: month, amount: found.reduce((n, t) => n + t.amount, 0) } })
    }
    for (const t of theirs) if (t.categoryId !== into) ops.push({ c: 'targets', id: t.id, v: null })
  }

  for (const id of old) ops.push({ c: 'accounts', id, v: { ...db.accounts.get(id)!, closed: true } })
  const taxes = db.accounts.get('taxes')
  if (taxes?.name === 'Taxes and fees') ops.push({ c: 'accounts', id: 'taxes', v: { ...taxes, name: 'Fees and taxes' } })
  // Last, so an interrupted move is finished next time.
  ops.push({ c: 'settings', id: FLAG, v: { id: FLAG, value: true } })
  return ops
}
