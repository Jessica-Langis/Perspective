// Household rules learned from corrections. Deterministic: a rule applies when
// every condition holds; the highest priority, then most specific, wins.
import { DEFAULT_ACCOUNTS, isCategory, list, UNCAT_IN, UNCAT_OUT, type DB, type Op, type Rec, type Txn } from '../data/model.ts'

export type Rule = Rec & {
  contains: string; accountId?: string; min?: number | null; max?: number | null
  categoryId?: string; merchant?: string; projectId?: string; priority: number; enabled: boolean; except?: string[]
  source: 'learned' | 'manual' | 'fixed'; uses?: number
  /** For the fixed payees, whose bank wording runs words together. */
  pattern?: RegExp
  /** Fixed payees that apply to money in as well. */
  bothWays?: boolean
  /** A card payment: from a bank account going out, or arriving on the card. */
  cardPayment?: 'out' | 'in'
}

/** Payees the household always files the same way. Its own rules still come first. */
const FIXED: Rule[] = ([['online transfer', /\bonline (banking )?(transfer|xfer)|\b(transfer|xfer) (to|from) (sav|savings|chk|checking)\b/, 'transfer'], ['amazon', /\b(amazon|amzn)/, 'shopping'],
  ['youtube', /youtube/, 'shopping'], ['paramount', /paramount/, 'shopping'], ['ufc', /\bufc/, 'shopping'],
  ['meta', /\b(meta|facebk)\b/, 'shopping'], ['safeway', /\bsafeway/, 'groceries'],
  ['chefstore', /chef ?'?store/, 'groceries'], ["martin's fresh", /martin'?s fresh/, 'groceries'], ['instacart', /instacart/, 'groceries'], ['winco', /\bwinco/, 'groceries'],
  ['ikea', /\bikea\b/, 'housing'], ['rudis', /\brudis\b/, 'shopping'], ['thredup', /thred ?up/, 'shopping'], ['hone', /\bhone\b/, 'health'],
  ['prog direct', /\bprog(ressive)? direct/, 'transport'], ['schwab', /^(?!.*charles).*\bschwab/, 'transport'], ['city of', /\bcity of\b/, 'housing'],
  ['student loan', /stud(e)?nt ?l(oa)?n|\badvs ?ed|sallie ?mae/, 'student-loans']] as const)
  .map(([contains, pattern, categoryId]) => ({ id: `fixed-${contains}`, contains: '', pattern, categoryId, priority: 0, enabled: true, source: 'fixed', bothWays: categoryId === 'transfer' }))
// The card's own statement lists what was bought, so paying it is only a transfer.
FIXED.unshift(
  { id: 'fixed-card-out', contains: '', pattern: /payment to chase|chase (credit )?card|chase .*(e-?pay|autopay|payment)|capital ?one|\bdiscover\b/, cardPayment: 'out', categoryId: 'transfer', priority: 0, enabled: true, source: 'fixed' },
  { id: 'fixed-card-in', contains: '', pattern: /payment|autopay|thank you/, cardPayment: 'in', categoryId: 'transfer', priority: 0, enabled: true, source: 'fixed' })

/** Well-known merchants: a first guess when the household has nothing of its own to go on. */
const KNOWN: [RegExp, string][] = [
  [/uber ?\*? ?eats|doordash|grubhub|starbucks|dunkin|mcdonald|chipotle|taco bell|chick-?fil-?a|subway|domino'?s|pizza/, 'dining'],
  [/trader joe|whole foods|wholefds|kroger|aldi\b|publix|wegmans|h-e-b|sprouts|costco|grocery/, 'groceries'],
  [/\b(shell|chevron|exxon|mobil|arco)\b|\buber\b|\blyft\b|parking|\btoll\b/, 'transport'],
  [/\btarget\b|wal-?mart|best ?buy|\bebay\b|\betsy\b/, 'shopping'],
  [/home depot|lowe'?s/, 'housing'],
  [/netflix|hulu|disney ?(\+|plus)|spotify|steam(games)?\b|playstation|xbox|nintendo|\bamc\b|cinema/, 'shopping'],
  [/\bcvs\b|walgreens|pharmacy|dental/, 'health'],
  [/comcast|xfinity|verizon|t-?mobile|at&t|spectrum|pg&e|water (dept|utility)|electric/, 'housing'],
  [/(homeowners?|renters?) ins/, 'housing'],
  [/geico|state farm|progressive|allstate/, 'transport'],
  [/airlines?\b|airbnb|marriott|hilton|expedia/, 'shopping'],
  [/\b(rent|mortgage|hoa)\b/, 'housing'],
  [/\b(gym|fitness|membership|subscription)\b/, 'subscriptions'],
  [/day ?care|preschool|tuition/, 'children'],
  [/\b(interest|finance) charge/, 'taxes'],
  [/\bdmv\b|\btax(es)?\b/, 'taxes'],
  [/chewy|petco|pet ?smart|veterinar|\bvet (clinic|hospital)|animal (clinic|hospital)/, 'pets'],
  [/\b(cafe|coffee|restaurant|grill|bakery|diner|taqueria|sushi)\b/, 'dining'],
]
const KNOWN_WHY = 'A well-known merchant'

/** The words of a description that identify the payee. */
export function merchantKey(description: string) {
  return description.toLowerCase().replace(/\b(pos|debit|credit|card|purchase|ach|payment|pmt|recurring|checkcard|visa|mc)\b/g, ' ')
    .replace(/[#*]?\b\w*\d\w*\b/g, ' ').replace(/[^a-z& ]+/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ')
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim()

export const moneySide = (db: DB, t: Txn) => t.postings.find((p) => ['asset', 'liability'].includes(db.accounts.get(p.accountId)?.kind))
export const categorySide = (db: DB, t: Txn) => t.postings.find((p) => isCategory(db.accounts.get(p.accountId)))

export function matches(db: DB, r: Rule, t: Txn) {
  if (!r.enabled || r.except?.includes(t.id)) return false
  if (r.contains && !` ${norm(t.description)} `.includes(norm(r.contains))) return false
  const side = moneySide(db, t)
  // Money out only: pay or a refund from the same name is left as it is.
  if (r.cardPayment) {
    const account = side && db.accounts.get(side.accountId)
    if (!r.pattern!.test(t.description.toLowerCase())) return false
    if (r.cardPayment === 'out' ? !(side && side.amount < 0 && account?.kind === 'asset') : !(side && side.amount > 0 && account?.subtype === 'creditCard')) return false
  } else if (r.pattern && (!r.pattern.test(t.description.toLowerCase()) || !(side && (r.bothWays || side.amount < 0)))) return false
  if (r.accountId && side?.accountId !== r.accountId) return false
  const size = Math.abs(side?.amount ?? 0)
  if (r.min != null && size < r.min) return false
  if (r.max != null && size > r.max) return false
  return true
}

const weight = (r: Rule) => r.priority * 1000 + (r.accountId ? 100 : 0) + (r.min != null || r.max != null ? 50 : 0) + norm(r.contains).length
export const ranked = (db: DB) => (list(db, 'rules') as Rule[]).sort((a, b) => weight(b) - weight(a) || a.id.localeCompare(b.id))
export const ruleFor = (db: DB, t: Txn) => ranked(db).find((r) => matches(db, r, t)) ?? fixedFor(db, t)

/** The fixed payee, pointed at the household's own category of that name if it has one instead. */
function fixedFor(db: DB, t: Txn): Rule | undefined {
  const r = FIXED.find((x) => matches(db, x, t))
  if (!r || db.accounts.has(r.categoryId!)) return r
  const name = DEFAULT_ACCOUNTS.find((a) => a.id === r.categoryId)?.name.toLowerCase()
  const own = list(db, 'accounts').find((a) => String(a.name).toLowerCase() === name)
  return own ? { ...r, categoryId: own.id } : undefined
}

/** Entries already recorded that a fixed payee files elsewhere, and uncategorised ones at a
 * well-known merchant. Hand-set and Transfer entries stay. */
export function fixedOps(db: DB): Op[] {
  return (list(db, 'txns') as Txn[]).flatMap((t) => {
    const now = categorySide(db, t)?.accountId
    if (t.voided || now === 'transfer') return []
    let r = ruleFor(db, t)
    if (!r && now === UNCAT_OUT) {
      const s = suggest(db, t)
      if (s.why === KNOWN_WHY) r = { id: 'known', contains: '', categoryId: s.categoryId, priority: 0, enabled: true, source: 'fixed' }
    }
    const next = r?.source === 'fixed' && db.accounts.has(r.categoryId!) ? applyRule(db, r, t) : null
    return next ? [{ c: 'txns' as const, id: t.id, v: next }] : []
  })
}

/** The transaction as the rule would make it, or null if nothing would change. A hand correction is never overwritten. */
export function applyRule(db: DB, r: Rule, t: Txn): Txn | null {
  if (t.locked) return null
  const side = categorySide(db, t)
  let next: Txn = t
  const target = r.categoryId ? db.accounts.get(r.categoryId) : undefined
  if (target && side && side.accountId !== target.id && t.postings.length === 2) {
    next = { ...next, postings: next.postings.map((p) => (p === side ? { ...p, accountId: target.id } : p)) }
  }
  if (r.merchant && t.description !== r.merchant) next = { ...next, memo: next.memo || t.description, description: r.merchant }
  if (r.projectId && t.projectId !== r.projectId) next = { ...next, projectId: r.projectId }
  return next === t ? null : next
}

export function preview(db: DB, r: Rule) {
  return (list(db, 'txns') as Txn[]).filter((t) => !t.voided && matches(db, r, t)).map((t) => ({ before: t, after: applyRule(db, r, t) }))
    .filter((x): x is { before: Txn; after: Txn } => !!x.after)
}

export const historyOps = (db: DB, r: Rule): Op[] => preview(db, r).map((x) => ({ c: 'txns', id: x.after.id, v: x.after }))

/** Rules that could both claim a transaction but disagree. */
export function conflicts(db: DB, r: Rule) {
  const hit = (list(db, 'txns') as Txn[]).filter((t) => matches(db, r, t))
  return ranked(db).filter((o) => o.id !== r.id && o.categoryId && r.categoryId && o.categoryId !== r.categoryId && hit.some((t) => matches(db, o, t)))
}

/**
 * Category for a new transaction: a rule first, else what the same payee was
 * last corrected to, but only when the corrections agree.
 */
export function suggest(db: DB, t: Txn): { categoryId: string; why: string; rule?: Rule } {
  const amount = moneySide(db, t)?.amount ?? 0
  const rule = ruleFor(db, t)
  if (rule?.categoryId) return { categoryId: rule.categoryId, why: `Rule: "${rule.contains}"`, rule }
  const key = merchantKey(t.description)
  if (key) {
    const seen = new Map<string, number>()
    for (const o of list(db, 'txns') as Txn[]) {
      if (o.voided || merchantKey(o.description) !== key) continue
      const side = categorySide(db, o)
      if (side && ![UNCAT_IN, UNCAT_OUT].includes(side.accountId) && (side.amount > 0) === (amount < 0)) seen.set(side.accountId, (seen.get(side.accountId) ?? 0) + 1)
    }
    const total = [...seen.values()].reduce((a, b) => a + b, 0)
    const best = [...seen].sort((a, b) => b[1] - a[1])[0]
    if (best && total >= 2 && best[1] / total >= 0.8) return { categoryId: best[0], why: `${best[1]} of ${total} earlier "${key}" entries` }
  }
  const known = amount < 0 ? KNOWN.find(([re]) => re.test(t.description.toLowerCase())) : undefined
  if (known) return { categoryId: known[1], why: KNOWN_WHY }
  // Money in is income unless something says otherwise; only spending waits to be sorted.
  return { categoryId: amount < 0 ? UNCAT_OUT : 'pay', why: 'Not recognised yet' }
}
