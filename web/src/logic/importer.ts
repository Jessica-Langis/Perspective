// Statement import: column detection, categories, duplicates, transfers, rollback.
import { engine } from '../engine.ts'
import { list, uid, OPENING, type DB, type Op, type Rec, type Txn } from '../data/model.ts'
import { addDays, dayGap, money } from '../data/format.ts'
import { categorySide, moneySide, suggest, applyRule, MOVING } from './rules.ts'
import { debtFor, debtsOwed, openingMoves, owedOn, payment } from './debtpay.ts'

export type Mapping = {
  skipLines: number; date: number; dateFormat: 'monthDayYear' | 'yearMonthDay' | 'dayMonthYear'; description: number
  memo?: number | null; amount?: number | null; moneyOut?: number | null; moneyIn?: number | null; flipSign: boolean; externalId?: number | null
}

/** Guesses the columns from the first rows. `confident` is false when a required column was not found. */
export function detectMapping(sample: string[][]): { mapping: Mapping; confident: boolean; header: string } {
  const dateLike = /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/
  let head = sample.findIndex((r) => r.some((c) => /date/i.test(c)) && r.length > 1 && !r.some((c) => dateLike.test(c.trim())))
  const names = head >= 0 ? sample[head].map((c) => c.trim().toLowerCase()) : []
  const find = (...res: RegExp[]) => { for (const re of res) { const i = names.findIndex((n) => re.test(n)); if (i >= 0) return i } return null }
  const data = sample.slice(head + 1)
  const first = data[0] ?? []
  let date = find(/^(trans.*|posting |posted )?date/, /date/) ?? first.findIndex((c) => dateLike.test(c.trim()))
  const out = find(/^debit/, /withdrawal/, /money out/)
  const into = find(/^credit$/, /^credit amount/, /deposit/, /money in/)
  const split = out !== null && into !== null
  let amount = split ? null : find(/^amount/, /amount/)
  if (amount === null && !split) { const i = first.findIndex((c, i) => i !== date && /^\(?-?\$?[\d,]+\.\d{2}\)?-?$/.test(c.trim())); amount = i >= 0 ? i : null }
  let description = find(/^description/, /payee/, /merchant/, /name/, /memo/, /detail/)
  if (description === null) description = first.findIndex((c, i) => i !== date && i !== amount && /[a-z]{3}/i.test(c))
  const values = data.map((r) => r[date]?.trim() ?? '').filter(Boolean)
  const parts = values.map((v) => v.split(/[/.-]/))
  const dateFormat = parts.some((p) => p[0]?.length === 4) ? 'yearMonthDay' : parts.some((p) => Number(p[0]) > 12) ? 'dayMonthYear' : 'monthDayYear'
  const confident = date >= 0 && description >= 0 && (split || amount !== null)
  return {
    mapping: { skipLines: head + 1, date: Math.max(date, 0), dateFormat, description: Math.max(description, 0), amount, moneyOut: split ? out : null,
      moneyIn: split ? into : null, flipSign: false, memo: find(/^memo$/, /notes?$/) === description ? null : find(/^memo$/, /notes?$/), externalId: find(/reference|transaction id|fitid/) },
    confident,
    header: names.join('|'),
  }
}

export type PreviewRow = { line: number; status: 'new' | 'entered' | 'duplicate' | 'transfer' | 'error'; error?: string; txn?: Txn; why?: string; matchId?: string; debt?: { accountId: string; principal: number } }

const PAID = /payment|autopay|online pmt|thank you|e-?pay/i

/** The other account's record of this same movement: amount and date are not enough on their own. */
const counterpart = (db: DB, accountId: string, amount: number, date: string, description: string, used: Set<string>) =>
  (list(db, 'txns') as Txn[]).find((t) => {
    if (t.voided || used.has(t.id) || t.postings.length !== 2) return false
    const side = moneySide(db, t)
    const other = categorySide(db, t)
    if (!side || !other || side.accountId === accountId || side.amount !== -amount || Math.abs(dayGap(t.date, date)) > 4) return false
    if (other.accountId === 'transfer') return MOVING.test(description.toLowerCase()) || PAID.test(description)
    // Anything the household filed by hand, or a real category, is left as it is.
    if (t.locked || !['uncategorized-expense', 'pay'].includes(other.accountId)) return false
    const card = db.accounts.get(accountId)?.subtype === 'creditCard' || db.accounts.get(side.accountId)?.subtype === 'creditCard'
    const says = (d: string) => MOVING.test(d.toLowerCase()) || (card && PAID.test(d))
    return says(t.description) && says(description)
  })

/** A transfer already recorded from the other account's statement. */
const fromOtherSide = (db: DB, t: Txn, accountId: string) =>
  !!t.batchId && db.batches.get(t.batchId)?.accountId !== accountId && !t.prints?.[accountId] &&
  t.postings.some((p) => p.accountId !== accountId && db.accounts.get(p.accountId)?.kind === 'asset')

/** A purchase typed by hand, or a transfer, waiting for this account's bank line. */
const typedIn = (db: DB, accountId: string, amount: number, date: string, used: Set<string>) =>
  (list(db, 'txns') as Txn[])
    .filter((t) => !t.voided && !used.has(t.id) && ((!t.batchId && !t.print && !t.externalId && !t.prints?.[accountId]) || fromOtherSide(db, t, accountId)) &&
      !t.postings.some((p) => p.accountId === OPENING) && t.postings.some((p) => p.accountId === accountId && p.amount === amount) && Math.abs(dayGap(t.date, date)) <= 4)
    .sort((x, y) => Math.abs(dayGap(x.date, date)) - Math.abs(dayGap(y.date, date)))[0]

/**
 * `asNew` holds the line numbers the owner says are a second purchase, not the one
 * already typed; `notDebt` those that are spending although they look like a debt payment.
 */
export function previewImport(db: DB, accountId: string, text: string, mapping: Mapping, asNew: Set<number> = new Set(), notDebt: Set<number> = new Set()): PreviewRow[] {
  const rows = engine<any[]>('csvParse', { text, mapping })
  const existing = new Map<string, number>()
  const ids = new Set<string>()
  for (const t of list(db, 'txns') as Txn[]) {
    const side = t.postings.find((p) => p.accountId === accountId)
    // A side folded into a linked transfer still knows its bank reference.
    if (side && t.linkedInto && t.externalId) ids.add(`${accountId}|${t.externalId}`)
    if (!side || t.voided) continue
    const prints = t.prints?.[accountId] ?? t.print
    if (prints) existing.set(prints, (existing.get(prints) ?? 0) + 1)
    if (t.externalId) ids.add(`${accountId}|${t.externalId}`)
  }
  const used = new Set<string>()
  const owed = new Map<string, number>()
  return rows.map((r): PreviewRow => {
    if (r.error) return { line: r.line, status: 'error', error: `${r.error} (${r.raw.join(', ').slice(0, 80)})` }
    const p = r.parsed
    // The n-th repeat of a row is a duplicate only if n copies are already recorded.
    const duplicate = p.externalId ? ids.has(`${accountId}|${p.externalId}`) : (existing.get(p.fingerprint) ?? 0) > p.occurrence
    const draft: Txn = { id: uid(), date: p.date, description: p.description, memo: p.memo, print: p.fingerprint, externalId: p.externalId,
      postings: [{ accountId, amount: p.amount }, { accountId: p.amount < 0 ? 'uncategorized-expense' : 'pay', amount: -p.amount }] }
    if (duplicate) return { line: r.line, status: 'duplicate', txn: draft }
    const entry = asNew.has(r.line) ? undefined : typedIn(db, accountId, p.amount, p.date, used)
    if (entry) { used.add(entry.id); return { line: r.line, status: 'entered', txn: draft, matchId: entry.id, why: `Already entered as "${entry.description}" on ${entry.date}` } }
    const match = counterpart(db, accountId, p.amount, p.date, p.description, used)
    if (match) { used.add(match.id); return { line: r.line, status: 'transfer', txn: draft, matchId: match.id, why: `Other side of "${match.description}" on ${match.date}` } }
    const s = suggest(db, draft)
    // A rule the owner made wins; otherwise a debt payment is not a category. A card
    // payment goes to the card itself when it is plain which one.
    const named = s.rule && db.accounts.get(s.categoryId)?.kind === 'liability' ? s.categoryId : null
    const debtId = notDebt.has(r.line) ? null : named && p.amount < 0 && db.accounts.get(accountId)?.kind === 'asset' ? named
      : s.rule?.cardPayment ? cardPaid(db, p.description) ?? debtFor(db, accountId, p.amount, p.date, p.description, p.memo)
        : s.rule ? null : debtFor(db, accountId, p.amount, p.date, p.description, p.memo)
    if (debtId) {
      const left = owed.get(debtId) ?? owedOn(db, debtId)
      const pay = left > 0 ? payment(db, debtId, p.amount, left) : { principal: -p.amount, interest: 0, escrow: 0, postings: [{ accountId: debtId, amount: -p.amount }] }
      owed.set(debtId, left - pay.principal)
      const extra = [pay.interest && `interest about ${money(pay.interest, true)}`, pay.escrow && `escrow ${money(pay.escrow, true)}`].filter(Boolean).join(', ')
      return { line: r.line, status: 'new', txn: { ...draft, postings: [draft.postings[0], ...pay.postings] }, debt: { accountId: debtId, principal: pay.principal },
        why: `Payment to ${db.accounts.get(debtId)?.name}${extra ? ` (${extra})` : ''}` }
    }
    let txn: Txn = { ...draft, postings: [draft.postings[0], { accountId: s.categoryId, amount: -p.amount }] }
    if (s.rule && !debtId) txn = applyRule(db, s.rule, txn) ?? txn
    return { line: r.line, status: 'new', txn, why: s.why }
  })
}

/** The one card owed money whose name carries the issuer the payment names. */
function cardPaid(db: DB, description: string) {
  const issuer = /chase|capital ?one|discover/i.exec(description)?.[0].toLowerCase().replace(' ', '')
  if (!issuer) return null
  const cards = debtsOwed(db).filter((a) => a.subtype === 'creditCard' && String(a.name).toLowerCase().replace(/ /g, '').includes(issuer))
  return cards.length === 1 ? String(cards[0].id) : null
}

/** Rows being added that are dated on or before the account's opening balance. */
export function openingOverlap(db: DB, accountId: string, rows: PreviewRow[]) {
  const opening = db.txns.get(`open-${accountId}`) as Txn | undefined
  if (!opening || opening.voided) return null
  const older = rows.filter((r) => (r.status === 'new' || r.status === 'transfer') && r.txn!.date <= opening.date)
  if (!older.length) return null
  const held = opening.postings.find((p) => p.accountId === accountId)!.amount
  return { opening, count: older.length, held, amount: held - older.reduce((n, r) => n + r.txn!.postings[0].amount, 0), date: addDays(older.map((r) => r.txn!.date).sort()[0], -1) }
}

/** `keepBalance` moves the opening entry back so the balance on its old date stays what was stated. */
export function importOps(db: DB, accountId: string, fileName: string, rows: PreviewRow[], header: string, mapping: Mapping, today: string, keepBalance = false): Op[] {
  const batchId = uid()
  const ops: Op[] = []
  const merged: { id: string; before: Txn }[] = []
  let added = 0
  for (const r of rows) {
    if (r.status === 'new') { ops.push({ c: 'txns', id: r.txn!.id, v: { ...r.txn!, batchId } }); added++ }
    if (r.status === 'entered') {
      const old = db.txns.get(r.matchId!) as Txn
      merged.push({ id: old.id, before: old })
      // The typed entry stays; it gains the bank's fingerprint so it is not added again.
      ops.push({ c: 'txns', id: old.id, v: { ...old, prints: { ...old.prints, [accountId]: r.txn!.print ?? '' }, ...(r.txn!.externalId && !old.externalId ? { externalId: r.txn!.externalId } : {}), memo: old.memo || r.txn!.description } })
    }
    if (r.status === 'transfer') {
      // One transfer, not an expense and an income.
      const old = db.txns.get(r.matchId!) as Txn
      const side = moneySide(db, old)!
      merged.push({ id: old.id, before: old })
      const prints = { [side.accountId]: old.print ?? '', [accountId]: r.txn!.print ?? '' }
      ops.push({ c: 'txns', id: old.id, v: { ...old, prints, postings: [side, { accountId, amount: -side.amount }] } })
    }
  }
  if (!ops.length) return []
  for (const { op, before } of openingMoves(db, rows.filter((r) => r.status === 'new' && r.debt).map((r) => ({ debtId: r.debt!.accountId, date: r.txn!.date, principal: r.debt!.principal })))) {
    merged.push({ id: before.id, before })
    ops.push(op)
  }
  const overlap = keepBalance ? openingOverlap(db, accountId, rows) : null
  if (overlap) {
    const { opening, amount, date } = overlap
    merged.push({ id: opening.id, before: opening })
    ops.push({ c: 'txns', id: opening.id, v: amount ? { ...opening, date, postings: [{ accountId, amount }, { accountId: OPENING, amount: -amount }] } : null })
  }
  const dates = rows.flatMap((r) => (r.txn ? [r.txn.date] : [])).sort()
  // One saved record holds only so much, so a long list of matched entries is kept in several.
  const [first = [], ...more] = pieces(merged)
  more.forEach((part, i) => ops.push({ c: 'batches', id: `${batchId}.${i + 2}`, v: { id: `${batchId}.${i + 2}`, partOf: batchId, merged: part } }))
  ops.push({ c: 'batches', id: batchId, v: { id: batchId, date: today, accountId, fileName, added, merged: first, from: dates[0], to: dates.at(-1),
    duplicates: rows.filter((r) => r.status === 'duplicate').length, rejected: rows.filter((r) => r.status === 'error').length, reversed: false } })
  if (header) ops.push({ c: 'mappings', id: hashId(header), v: { id: hashId(header), header, mapping, accountId } })
  return ops
}

function pieces<T>(list: T[], size = 30_000): T[][] {
  const out: T[][] = []
  let used = size
  for (const x of list) {
    const n = JSON.stringify(x).length + 1
    if (used + n > size) { out.push([x]); used = n } else { out.at(-1)!.push(x); used += n }
  }
  return out
}
/** The imports themselves, without the overflow records. */
export const imports = (db: DB) => list(db, 'batches').filter((b) => !b.partOf)

export const hashId = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return `m${(h >>> 0).toString(16)}` }
export const savedMapping = (db: DB, header: string): Rec | undefined => (header ? db.mappings.get(hashId(header)) : undefined)

/** Removes what an import added and puts merged transfers back as they were. */
export function reverseOps(db: DB, batchId: string): Op[] {
  const batch = db.batches.get(batchId)
  if (!batch || batch.reversed) return []
  const merged = [batch, ...list(db, 'batches').filter((b) => b.partOf === batchId)].flatMap((b) => b.merged as { id: string; before: Txn }[])
  const gone = (list(db, 'txns') as Txn[]).filter((t) => t.batchId === batchId)
  const leaving = new Set(gone.map((t) => t.id))
  // A linked transfer losing one side gives the other back as it was.
  const restored = gone.flatMap((t): Op[] => {
    const partner = db.txns.get(t.linked?.id ?? t.linkedInto) as Txn | undefined
    if (!partner || leaving.has(partner.id)) return []
    if (t.linked) { const { linkedInto: _, ...rest } = partner; return [{ c: 'txns', id: partner.id, v: { ...rest, voided: false } }] }
    const { linked, ...rest } = partner
    return [{ c: 'txns', id: partner.id, v: { ...rest, postings: linked.postings, prints: undefined } }]
  })
  return [
    ...gone.map((t): Op => ({ c: 'txns', id: t.id, v: null })),
    ...restored,
    ...merged.filter((m) => db.txns.has(m.id) || m.id.startsWith('open-')).map((m): Op => ({ c: 'txns', id: m.id, v: m.before })),
    { c: 'batches', id: batchId, v: { ...batch, reversed: true } },
    // The file is marked too, so it can be uploaded again.
    ...list(db, 'documents').filter((d) => d.batchId === batchId).map((d): Op => ({ c: 'documents', id: d.id, v: { ...d, status: 'reversed' } })),
  ]
}

/** Files whose records were taken back, including ones reversed before the file was marked. */
export const reversedDocs = (db: DB) => list(db, 'documents').filter((d) => d.status === 'reversed' || db.batches.get(d.batchId)?.reversed)

/** Takes reversed imports and their files off the lists. No entries, and nothing in Drive, are touched. */
export const clearReversedOps = (db: DB): Op[] => [
  ...list(db, 'batches').filter((b) => b.reversed || db.batches.get(b.partOf)?.reversed).map((b): Op => ({ c: 'batches', id: b.id, v: null })),
  ...reversedDocs(db).map((d): Op => ({ c: 'documents', id: d.id, v: null })),
]
