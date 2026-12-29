// A bill's category, so it is not also counted against a category's target. It is
// guessed from earlier entries for the same payee, then from words in the name.
import { list, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { categorySide, merchantKey } from './rules.ts'

const WORDS: [string, RegExp][] = [
  ['insurance', /insurance|assurance/],
  ['housing', /\b(rent|mortgage|hoa|lease)\b/],
  ['utilities', /power|electric|water|sewer|gas|garbage|trash|internet|fiber|phone|mobile|wireless|utilit/],
  ['children', /child|daycare|day care|preschool|tuition|school|nanny/],
  ['transport', /\b(car|auto|fuel|transit|parking)\b/],
  ['health', /health|dental|medical|pharmacy|clinic|therap/],
  ['subscriptions', /stream|netflix|hulu|spotify|subscription|fitness|gym|membership/],
  ['taxes', /\btax(es)?\b|dmv|license/],
]

export function billCategory(db: DB, name: string): string | null {
  const open = (id: string) => db.accounts.get(id)?.kind === 'expense' && !db.accounts.get(id)!.closed && id !== UNCAT_OUT
  const key = merchantKey(name)
  if (key) {
    const last = (list(db, 'txns') as Txn[]).filter((t) => !t.voided && merchantKey(t.description) === key)
      .sort((a, b) => b.date.localeCompare(a.date)).map((t) => categorySide(db, t)?.accountId ?? '').find(open)
    if (last) return last
  }
  const text = name.toLowerCase()
  return WORDS.find(([id, words]) => words.test(text) && open(id))?.[0] ?? null
}
