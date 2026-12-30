// The one-time move to the shorter category list. Each moved entry keeps its old
// category as a tag. Nothing is deleted except monthly targets that are added
// into the category that remains.
import { DEFAULT_ACCOUNTS, list, setting, type DB, type Op, type Rec, type Txn } from '../data/model.ts'

export const MERGED: Record<string, string> = {
  home: 'housing', utilities: 'housing', insurance: 'transport', clothing: 'shopping', gifts: 'shopping',
  entertainment: 'shopping', interest: 'taxes', 'other-income': 'pay', 'uncategorized-income': 'pay', 'interest-income': 'pay',
}
/** Names given by earlier releases, which may be replaced. A name the household chose stays. */
const EARLIER: Record<string, string[]> = {
  housing: ['Housing'], groceries: ['Groceries'], transport: ['Transportation'], children: ['Children'],
  shopping: ['Shopping'], taxes: ['Taxes and fees', 'Fees and taxes'], pay: ['Pay'],
}
const FLAG = 'merged-categories-2'

/** Insurance goes with what it covers. */
const insured = (text: string) => (/health|dental|medical|vision/i.test(text) ? 'health' : /home|house|renter/i.test(text) ? 'housing' : 'transport')

/** A default name changed after the move, applied whether or not the move has run. */
function renameOps(db: DB): Op[] {
  const shop = db.accounts.get('shopping')
  return shop?.name === 'Shopping and fun' ? [{ c: 'accounts', id: 'shopping', v: { ...shop, name: 'Entertainment and shopping' } }] : []
}

export function mergeOps(db: DB): Op[] {
  if (setting(db, FLAG, false)) return renameOps(db)
  const old = Object.keys(MERGED).filter((id) => db.accounts.has(id) && !db.accounts.get(id)!.closed && db.accounts.has(MERGED[id]))
  const renamed = Object.entries(EARLIER).filter(([id, names]) => names.includes(String(db.accounts.get(id)?.name)))
  if (!old.length && !renamed.length) return renameOps(db)
  const to = (id: string, text = '') => (!old.includes(id) ? id : id === 'insurance' && db.accounts.has(insured(text)) ? insured(text) : MERGED[id])
  const ops: Op[] = []

  for (const t of list(db, 'txns') as Txn[]) {
    if (!t.postings.some((p) => old.includes(p.accountId))) continue
    const postings = t.postings.map((p) => {
      if (!old.includes(p.accountId)) return p
      const tag = p.accountId === 'uncategorized-income' ? '' : String(db.accounts.get(p.accountId)!.name).toLowerCase()
      return { ...p, accountId: to(p.accountId, t.description), ...(tag && !p.tags?.includes(tag) ? { tags: [...(p.tags ?? []), tag] } : {}) }
    })
    const interest = !t.incomeClass && t.postings.some((p) => p.accountId === 'interest-income' && old.includes(p.accountId))
    ops.push({ c: 'txns', id: t.id, v: { ...t, postings, ...(interest ? { incomeClass: 'other' } : {}) } })
  }
  for (const c of ['rules', 'planned', 'schedules'] as const)
    for (const r of list(db, c)) if (old.includes(r.categoryId)) ops.push({ c, id: r.id, v: { ...r, categoryId: to(r.categoryId, String(r.contains ?? r.name ?? r.label ?? '')) } })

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
  for (const [id] of renamed) ops.push({ c: 'accounts', id, v: { ...db.accounts.get(id)!, name: DEFAULT_ACCOUNTS.find((a) => a.id === id)!.name } })
  // Last, so an interrupted move is finished next time.
  ops.push({ c: 'settings', id: FLAG, v: { id: FLAG, value: true } })
  return ops
}

/** Travel was folded into shopping and is a category of its own again. Once: what
 * was tagged when it moved, and travel bookings nobody filed by hand, go back. */
export function travelOps(db: DB, booking: (description: string) => boolean): Op[] {
  const travel = db.accounts.get('travel')
  if (!travel || setting(db, 'travel-restored', false)) return []
  const tagged = (p: Txn['postings'][number]) => p.accountId === 'shopping' && !!p.tags?.includes('travel')
  const txns = list(db, 'txns') as Txn[]
  // Also finishes a move that stopped part way, with the category already reopened.
  if (!travel.closed && !txns.some((t) => t.postings.some(tagged))) return []
  const ops: Op[] = []
  for (const t of txns) {
    const only = t.postings.filter((p) => p.accountId === 'shopping')
    // A booking is moved only when it is the whole of one unsplit entry nothing else was recorded about.
    const plain = !t.locked && t.postings.length === 2 && only.length === 1 && !only[0].tags?.length && booking(t.description)
    if (plain || t.postings.some(tagged)) ops.push({ c: 'txns', id: t.id, v: { ...t, postings: t.postings.map((p) => (tagged(p) || (plain && p === only[0]) ? { ...p, accountId: 'travel' } : p)) } })
  }
  if (travel.closed) ops.push({ c: 'accounts', id: 'travel', v: { ...travel, closed: false, necessity: 'discretionary' } })
  ops.push({ c: 'settings', id: 'travel-restored', v: { id: 'travel-restored', value: true } })
  return ops
}

/** Saved in pieces, but monthly targets all at once: half-added targets would be added again. */
export function batches(ops: Op[], size = 100): Op[][] {
  const out: Op[][] = []
  for (const op of ops) {
    const last = out.at(-1)
    if (last && ((op.c === 'targets' && last.at(-1)!.c === 'targets') || last.length < size)) last.push(op)
    else out.push([op])
  }
  return out
}
