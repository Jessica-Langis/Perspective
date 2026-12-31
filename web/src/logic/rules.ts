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

/** Words for the household's own accounts, as a bank writes them. */
const OWN = 'sav|savings|chk|checking|money market|mma|share|acct|account|x+ ?\\d|\\.{2,} ?\\d|\\d{4}'
/** A transfer between own accounts: it names one, or names nobody at all. "To Jordan Lee" is not one. */
const OWN_TRANSFER = new RegExp(`^(?!.*\\b(zelle|venmo|paypal|cash app|wire)\\b).*(\\b(transfer|xfer) (to|from) (${OWN})|\\bonline (banking )?(transfer|xfer)(?!.*\\b(to|from)\\b(?!.*\\b(${OWN}))))`)
/** Looks like money moving, whoever it is with. */
export const MOVING = /\b(transfer|xfer|trnsfr)\b/

/** Payees the household always files the same way. Its own rules still come first. */
const FIXED: Rule[] = ([['online transfer', OWN_TRANSFER, 'transfer'], ['amazon', /\b(amazon|amzn)/, 'shopping'],
  ['youtube', /youtube/, 'shopping'], ['paramount', /paramount/, 'shopping'], ['ufc', /\bufc/, 'shopping'],
  ['meta', /\b(meta|facebk)\b/, 'shopping'], ['safeway', /safeway/, 'groceries'],
  ['chefstore', /chef ?'?store/, 'groceries'], ["martin's fresh", /martin'?s fresh/, 'groceries'], ['instacart', /instacart/, 'groceries'], ['winco', /win ?co ?(foods?)?\b|winco/, 'groceries'],
  ['ikea', /\bikea\b/, 'housing'], ['rudis', /\brudis\b/, 'shopping'], ['thredup', /thred ?up/, 'shopping'], ['hone', /\bhone\b/, 'health'],
  ['prog direct', /\bprog(ressive)? direct/, 'transport'], ['schwab', /^(?!.*charles).*\bschwab/, 'transport'], ['city of', /\bcity of\b/, 'housing'],
  ['student loan', /stud(e)?nt ?l(oa)?n|\badvs ?ed|sallie ?mae/, 'student-loans']] as const)
  .map(([contains, pattern, categoryId]) => ({ id: `fixed-${contains}`, contains: '', pattern, categoryId, priority: 0, enabled: true, source: 'fixed', bothWays: categoryId === 'transfer' }))
// The card's own statement lists what was bought, so paying it is only a transfer.
FIXED.unshift(
  { id: 'fixed-card-out', contains: '', pattern: /payment to chase|chase (credit )?card|chase .*(e-?pay|autopay|payment)|capital ?one|\bdiscover\b/, cardPayment: 'out', categoryId: 'transfer', priority: 0, enabled: true, source: 'fixed' },
  { id: 'fixed-card-in', contains: '', pattern: /payment|autopay|thank you/, cardPayment: 'in', categoryId: 'transfer', priority: 0, enabled: true, source: 'fixed' })

/** Well-known merchants: a first guess when the household has nothing of its own to go on. */
const TRAVEL = /airlines?\b|alaska air|delta air|southwest air|airbnb|vrbo|marriott|hilton|hyatt|expedia|booking\.com|hotel|\binn\b/
export const isTravel = (description: string) => TRAVEL.test(wording(description))

const KNOWN: [RegExp, string][] = [
  [/uber ?eats|door ?dash|grubhub|starbucks|dunkin|mcdonald|chipotle|taco (bell|time)|chick-?fil-?a|subway|domino'?s|pizza|wendy'?s|burger|sonic drive|panda express|jack in the box|arby'?s|\bkfc\b|popeyes|dutch bros|olive garden|applebee|dairy queen|denny'?s|\bihop\b|panera|five guys|in-n-out|\btst\b|teriyaki|brewing|brewery|espresso|donuts?\b/, 'dining'],
  [/trader joe|whole foods|wholefds|kroger|\baldi\b|publix|wegmans|h-e-b|sprouts|costco|grocery|grocer\b|fred[ -]?meyer|albertsons|\bqfc\b|haggen|food ?maxx|sam'?s ?club|save ?a ?lot|food lion|\bmeijer\b|hy-?vee|ralphs|\bvons\b|super ?market|\bfoods\b|produce\b|butcher/, 'groceries'],
  [/\b(shell|chevron|exxon|mobil|arco|conoco|sinclair|cenex|texaco|valero|phillips 66|maverik)\b|circle k|7-?eleven|fuel|gas station|\buber\b|\blyft\b|parking|\btoll\b|auto ?zone|o'?reilly|napa auto|jiffy lube|\btires?\b|car ?wash|auto (parts|repair|body|service)|\bdmv\b|licensing|marina/, 'transport'],
  [/(homeowners?|renters?) ins|comcast|xfinity|verizon|t-?mobile|at&t|spectrum|ziply|centurylink|avista|pg&e|\bpud\b|water (dept|utility|district)|electric|sewer|garbage|disposal|waste management|home ?depot|lowe'?s|ace hardware|hardware|sherwin|nursery/, 'housing'],
  [/geico|state farm|progressive|allstate/, 'transport'],
  [/apple\.? ?com.?bill|google (one|storage)|openai|chatgpt|adobe|microsoft|patreon|audible|siriusxm|peloton|\b(gym|fitness|membership|subscription)\b/, 'subscriptions'],
  [/chewy|petco|pet ?smart|veterinar|\bvet (clinic|hospital)|animal (clinic|hospital)/, 'pets'],
  [/\bcvs\b|walgreens|rite ?aid|pharmacy|dental|dentist|orthodont|optical|optometr|\beye\b|clinic|hospital|medical|physician|pediatric|chiropract|therapy/, 'health'],
  [/\btarget\b|wal-?mart|wm supercenter|best ?buy|\bebay\b|\betsy\b|\bross\b|t ?j ?maxx|marshalls|kohl'?s|old navy|macy'?s|nordstrom|dollar (tree|general)|michaels|hobby lobby|barnes|\brei\b|sporting|cabela|sephora|\bulta\b|temu|shein|wayfair/, 'shopping'],
  [/netflix|hulu|disney ?(\+|plus)|spotify|steam(games)?\b|playstation|xbox|nintendo|\bamc\b|cinema|theat(er|re)|museum|ticketmaster/, 'shopping'],
  [TRAVEL, 'travel'],
  [/\b(rent|mortgage|hoa)\b/, 'housing'],
  [/day ?care|preschool|tuition|school district|\bpta\b/, 'children'],
  [/(interest|finance) charge|overdraft|\bnsf\b|atm fee|annual fee|service (charge|fee)|late fee|\btax(es)?\b/, 'taxes'],
  [/\b(cafe|coffee|restaurant|grill|bakery|diner|taqueria|sushi|bistro|deli)\b/, 'dining'],
]
const KNOWN_WHY = 'A well-known merchant'

/** Apps and checks that say how money moved, not what it bought. */
export const PERSON = /\b(venmo|zelle|cash ?app)\b|^check\b/
const REFUND = /\b(refund|return|reversal|rebate)\b/

/** The words of a description that identify the payee. */
export function merchantKey(description: string) {
  return description.toLowerCase().replace(/\b(pos|debit|credit|card|purchase|ach|payment|pmt|recurring|checkcard|visa|mc)\b/g, ' ')
    .replace(/[#*]?\b\w*\d\w*\b/g, ' ').replace(/[^a-z& ]+/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ')
}

/** Words that name how money moved and nothing else. */
const BARE = new Set(['withdrawal', 'deposit', 'transfer', 'debit', 'credit', 'check', 'payment', 'ach', 'eft', 'pos', 'purchase', 'online', 'electronic', 'external', 'internal', 'withdraw'])
const bare = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean).every((w) => BARE.has(w))
type Worded = { description: string; memo?: string }
/** The words to read an entry by: a bare "WITHDRAWAL" says who it was in the bank's memo. */
export const textOf = (t: Worded) => (bare(t.description) && t.memo ? `${t.description} ${t.memo}` : t.description)
/** Who an entry is with, or '' when nothing says: two bare withdrawals are not one payee. */
export function keyOf(t: Worded) {
  const who = bare(t.description) && t.memo ? t.memo : t.description
  return bare(who) ? '' : merchantKey(who)
}

/** Bank wording with the store numbers and punctuation pulled apart from the names. */
const wording = (s: string) => s.toLowerCase().replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').replace(/[_*#\s]+/g, ' ')

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim()

export const moneySide = (db: DB, t: Txn) => t.postings.find((p) => ['asset', 'liability'].includes(db.accounts.get(p.accountId)?.kind))
export const categorySide = (db: DB, t: Txn) => t.postings.find((p) => isCategory(db.accounts.get(p.accountId)))

export function matches(db: DB, r: Rule, t: Txn) {
  if (!r.enabled || r.except?.includes(t.id)) return false
  if (r.contains && !` ${norm(textOf(t))} `.includes(norm(r.contains))) return false
  const side = moneySide(db, t)
  // Money out only: pay or a refund from the same name is left as it is.
  if (r.cardPayment) {
    const account = side && db.accounts.get(side.accountId)
    if (!r.pattern!.test(wording(textOf(t)))) return false
    if (r.cardPayment === 'out' ? !(side && side.amount < 0 && account?.kind === 'asset') : !(side && side.amount > 0 && account?.subtype === 'creditCard')) return false
  } else if (r.pattern && (!r.pattern.test(wording(textOf(t))) || !(side && (r.bothWays || side.amount < 0)))) return false
  if (r.accountId && side?.accountId !== r.accountId) return false
  const size = Math.abs(side?.amount ?? 0)
  if (r.min != null && size < r.min) return false
  if (r.max != null && size > r.max) return false
  return true
}

const weight = (r: Rule) => r.priority * 1000 + (r.accountId ? 100 : 0) + (r.min != null || r.max != null ? 50 : 0) + norm(r.contains).length
export const ranked = (db: DB) => (list(db, 'rules') as Rule[]).sort((a, b) => weight(b) - weight(a) || a.id.localeCompare(b.id))
export const ruleFor = (db: DB, t: Txn) => ranked(db).find((r) => matches(db, r, t)) ?? fixedUnlessCorrected(db, t)

/** A built-in payee gives way to what the household has since corrected it to by hand. */
function fixedUnlessCorrected(db: DB, t: Txn) {
  const r = fixedFor(db, t)
  if (!r || r.categoryId === 'transfer') return r
  const said = agreed(db, t, true)
  return said && said.id !== r.categoryId ? undefined : r
}

/** Where earlier entries from this payee went, when they agree; `byHand` counts only corrections. */
function agreed(db: DB, t: Txn, byHand = false): { id: string; n: number; of: number; key: string } | null {
  const key = keyOf(t)
  if (!key || PERSON.test(t.description.toLowerCase())) return null
  const amount = moneySide(db, t)?.amount ?? 0
  const seen = new Map<string, number>()
  for (const o of list(db, 'txns') as Txn[]) {
    if (o.voided || o.id === t.id || (byHand && !o.locked) || keyOf(o) !== key) continue
    const side = categorySide(db, o)
    if (side && ![UNCAT_IN, UNCAT_OUT].includes(side.accountId) && (side.amount > 0) === (amount < 0)) seen.set(side.accountId, (seen.get(side.accountId) ?? 0) + 1)
  }
  const of = [...seen.values()].reduce((a, b) => a + b, 0)
  const best = [...seen].sort((a, b) => b[1] - a[1])[0]
  return best && of >= 2 && best[1] / of >= 0.8 ? { id: best[0], n: best[1], of, key } : null
}

const knownFor = (description: string) => KNOWN.find(([re]) => re.test(wording(description)))?.[1]

/** Money back for something bought, filed where the purchase was, so it comes off that spending. */
function refunded(db: DB, t: Txn): string | undefined {
  const side = moneySide(db, t)
  const text = wording(t.description)
  if (!side || side.amount <= 0 || /\b(tax|irs|treasury)\b/.test(text)) return undefined
  const onCard = db.accounts.get(side.accountId)?.subtype === 'creditCard'
  if (!REFUND.test(text) && !(onCard && !/payment|autopay|thank you|reward|cash ?back/.test(text))) return undefined
  const out = { ...t, description: t.description.replace(new RegExp(REFUND, 'gi'), ' '), postings: t.postings.map((p) => ({ ...p, amount: -p.amount })) }
  return fixedFor(db, out)?.categoryId ?? agreed(db, out)?.id ?? knownFor(out.description)
}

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
  // A loan or card is paid only by money leaving a bank account.
  const paying = target?.kind === 'liability' ? moneySide(db, t) : undefined
  if (target?.kind === 'liability' && !(paying && paying.amount < 0 && db.accounts.get(paying.accountId)?.kind === 'asset')) return null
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
  const said = agreed(db, t)
  if (said) return { categoryId: said.id, why: `${said.n} of ${said.of} earlier "${said.key}" entries` }
  if (amount > 0) {
    if (/\breimb/.test(wording(t.description))) return { categoryId: 'reimbursement', why: 'Says it is a reimbursement' }
    const back = refunded(db, t)
    if (back && db.accounts.has(back)) return { categoryId: back, why: 'Money back for a purchase' }
  }
  const known = amount < 0 && !PERSON.test(t.description.toLowerCase()) ? knownFor(textOf(t)) : undefined
  if (known) return { categoryId: known, why: KNOWN_WHY }
  // Money in is income unless something says otherwise; only spending waits to be sorted.
  return { categoryId: amount < 0 ? UNCAT_OUT : 'pay', why: 'Not recognised yet' }
}
