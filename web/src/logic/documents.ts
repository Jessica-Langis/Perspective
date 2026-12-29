// Recognises a document from its text and pulls out what it says. Every field
// is a suggestion for review; nothing is recorded without confirmation.
import { list, uid, type DB, type Op, type Rec, type Txn } from '../data/model.ts'
import { addDays, dayGap } from '../data/format.ts'
import { merchantKey, moneySide, categorySide, suggest } from './rules.ts'

export const DOC_TYPES = {
  transactions: 'Transaction export', bankStatement: 'Bank statement', cardStatement: 'Credit card statement', paystub: 'Paystub',
  w2: 'W-2', tax: 'Tax document', receipt: 'Receipt', loan: 'Mortgage or loan statement', retirement: 'Retirement or investment statement',
  bill: 'Bill or invoice', insurance: 'Insurance', medical: 'Medical bill', other: 'Other',
} as const
export type DocType = keyof typeof DOC_TYPES

export const FOLDER_FOR: Record<DocType, string> = {
  transactions: 'Bank Statements', bankStatement: 'Bank Statements', cardStatement: 'Credit Cards', paystub: 'Payroll', w2: 'Taxes', tax: 'Taxes',
  receipt: 'Receipts', loan: 'Loans and Mortgages', retirement: 'Investments and Retirement', bill: 'Bills and Insurance',
  insurance: 'Bills and Insurance', medical: 'Bills and Insurance', other: 'Other',
}

const SIGNS: [DocType, RegExp[]][] = [
  ['w2', [/\bw-?2\b/i, /wage and tax statement/i, /wages, tips/i]],
  ['paystub', [/pay ?stub|earnings statement|pay date|pay period/i, /gross pay|total gross/i, /net pay/i, /federal (income|withholding)|fed w\/h|fica|oasdi/i]],
  ['cardStatement', [/minimum payment due/i, /credit (limit|card)/i, /new balance/i, /payment due date/i]],
  ['loan', [/mortgage|loan (number|statement)|principal balance/i, /principal/i, /interest rate/i, /escrow/i]],
  ['retirement', [/401\s?\(?k\)?|403\s?\(?b\)?|roth ira|brokerage|retirement/i, /vested|contributions?/i, /(account|ending|market) value/i]],
  ['bankStatement', [/(checking|savings) (account )?statement|account summary/i, /(beginning|opening) balance/i, /(ending|closing) balance/i]],
  ['insurance', [/insurance|policy (number|period)/i, /premium/i, /coverage|deductible/i]],
  ['medical', [/patient|provider/i, /insurance paid|amount billed|you owe/i, /date of service/i]],
  ['tax', [/form 10(40|99)|internal revenue|tax return/i]],
  ['receipt', [/subtotal/i, /\btotal\b/i, /\b(cash|visa|mastercard|debit|change due|approved)\b/i, /thank you/i]],
  ['bill', [/amount due/i, /due date/i, /invoice|bill(ing)? (date|period)/i]],
]

export function classify(text: string, name = ''): { type: DocType; hits: number; of: number } {
  if (/\.(csv|xlsx)$/i.test(name) && /date/i.test(text.slice(0, 500)) && /amount|debit|credit/i.test(text.slice(0, 500))) return { type: 'transactions', hits: 2, of: 2 }
  let best = { type: 'other' as DocType, hits: 0, of: 0 }
  for (const [type, signs] of SIGNS) {
    const hits = signs.filter((s) => s.test(text)).length
    if (hits >= 2 && hits > best.hits) best = { type, hits, of: signs.length }
  }
  return best
}

const AMOUNT = String.raw`\(?-?\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}\)?|\$?\s?\d+\.\d{2}`
export const cents = (s: string) => Math.round(Number(s.replace(/[$,\s()]/g, '')) * 100) * (/^\s*\(|-/.test(s) ? -1 : 1)

/** The first amount that follows a label on the same line. */
function after(text: string, ...labels: string[]): number | null {
  for (const label of labels) {
    const m = text.match(new RegExp(`(?:${label})[^\\n\\d$(-]{0,30}?(${AMOUNT})`, 'i'))
    if (m) return cents(m[1])
  }
  return null
}

export function findDate(text: string, ...labels: string[]): string | null {
  const pattern = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2},? \d{4})`
  for (const label of [...labels, '']) {
    const m = text.match(new RegExp(label ? `(?:${label})[^\\n]{0,25}?${pattern}` : pattern, 'i'))
    if (!m) continue
    const d = isoDate(m[1])
    if (d) return d
  }
  return null
}

export function isoDate(s: string): string | null {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return s
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (m) {
    const [, mo, d, y] = m
    if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return null
    return `${y.length === 2 ? '20' + y : y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  const t = new Date(`${s.replace('.', '')} 12:00:00 UTC`)
  return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10)
}

export type Fields = Record<string, any>
const firstLine = (text: string) => text.split('\n').map((l) => l.trim()).find((l) => /[a-z]{3}/i.test(l))?.slice(0, 60) ?? ''

export function receiptItems(text: string) {
  const items: { name: string; amount: number }[] = []
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(.{2,60}?)\s+(-?\$?\d+\.\d{2})\s*[A-Z]?$/)
    if (!m || /total|tax|change|cash|visa|master|debit|balance|tender|payment|savings|approved/i.test(m[1])) continue
    const name = m[1].replace(/\s{2,}/g, ' ').replace(/^\d{5,}\s*/, '').trim()
    if (name && cents(m[2])) items.push({ name, amount: cents(m[2]) })
  }
  return items
}

export function extract(type: DocType, text: string): Fields {
  switch (type) {
    case 'paystub': return {
      employer: firstLine(text), payDate: findDate(text, 'pay date|check date|payment date'), gross: after(text, 'gross pay', 'total gross', 'gross earnings'),
      net: after(text, 'net pay', 'net amount', 'take home'), federalTax: after(text, 'federal income tax', 'federal withholding', 'fed withholding', 'fed w/h', 'federal tax'),
      socialSecurityTax: after(text, 'social security', 'oasdi', 'fica ss'), medicareTax: after(text, 'medicare'), stateTax: after(text, 'state income tax', 'state tax'),
      traditional: after(text, '401\\s?\\(?k\\)?(?! roth| match)', '403\\s?\\(?b\\)?'), roth: after(text, 'roth 401\\s?\\(?k\\)?', 'roth'),
      employerMatch: after(text, '(?:401\\s?\\(?k\\)? )?match', 'employer match'), hsa: after(text, 'hsa'), healthFsa: after(text, 'fsa'),
      otherPretax: after(text, 'medical', 'dental'), waPaidLeave: after(text, 'paid leave', 'pfml'), waCares: after(text, 'wa cares', 'long.term care'),
    }
    case 'receipt': return { merchant: firstLine(text), date: findDate(text), total: after(text, '(?<!sub)(?<!sub )total(?! savings)', 'amount'), tax: after(text, 'tax'), items: receiptItems(text) }
    case 'bankStatement': return { institution: firstLine(text), date: findDate(text, 'statement date|period ending|through|closing date'),
      openingBalance: after(text, 'beginning balance', 'opening balance'), closingBalance: after(text, 'ending balance', 'closing balance') }
    case 'cardStatement': return { institution: firstLine(text), date: findDate(text, 'statement (closing )?date|closing date'),
      closingBalance: after(text, 'new balance', 'statement balance'), minimum: after(text, 'minimum payment due', 'minimum payment'),
      dueDate: findDate(text, 'payment due date', 'due date'), apr: text.match(/(\d{1,2}\.\d{2})\s?%/)?.[1] ?? null }
    case 'loan': return { institution: firstLine(text), date: findDate(text, 'statement date'), closingBalance: after(text, 'principal balance', 'outstanding principal', 'loan balance', 'current balance'),
      payment: after(text, 'total (amount|payment) due', 'monthly payment', 'payment amount'), principal: after(text, 'principal(?! balance)'), interest: after(text, 'interest(?! rate)'),
      escrow: after(text, 'escrow'), apr: text.match(/interest rate[^\d\n]{0,15}(\d{1,2}\.\d{1,3})/i)?.[1] ?? null, dueDate: findDate(text, 'payment due date|due date') }
    case 'retirement': return { institution: firstLine(text), date: findDate(text, 'as of|period ending|statement date'), value: after(text, 'ending (market )?value', 'ending balance', 'total (account )?value', 'account value') }
    case 'w2': return { employer: firstLine(text), year: text.match(/\b20\d{2}\b/)?.[0] ?? null, gross: after(text, 'wages, tips, other comp[a-z.]*', 'wages'),
      federalTax: after(text, 'federal income tax withheld'), socialSecurityTax: after(text, 'social security tax withheld'), medicareTax: after(text, 'medicare tax withheld') }
    case 'bill': case 'insurance': case 'medical': return { provider: firstLine(text), date: findDate(text, 'bill(ing)? date|invoice date|statement date'),
      amountDue: after(text, 'amount due', 'total due', 'you owe', 'premium'), dueDate: findDate(text, 'due date|pay by') }
    default: return { date: findDate(text) }
  }
}

/** The fields that must be present before a document can be recorded. */
const REQUIRED: Partial<Record<DocType, string[]>> = {
  paystub: ['payDate', 'gross', 'net', 'federalTax'], receipt: ['date', 'total'], bankStatement: ['date', 'closingBalance'],
  cardStatement: ['date', 'closingBalance', 'dueDate'], loan: ['date', 'closingBalance'], retirement: ['date', 'value'], bill: ['amountDue', 'dueDate'],
}
export const missingFields = (type: DocType, f: Fields) => (REQUIRED[type] ?? []).filter((k) => f[k] === null || f[k] === undefined || f[k] === '')

/** Ledger entries a document may describe. More than one candidate is left for the owner to choose. */
export function candidates(db: DB, type: DocType, f: Fields): Txn[] {
  const want = type === 'receipt' ? f.total : type === 'paystub' ? f.net : type === 'bill' ? f.amountDue : null
  const date = f.date || f.payDate || f.dueDate
  if (!want || !date) return []
  const sign = type === 'paystub' ? 1 : -1
  return (list(db, 'txns') as Txn[]).filter((t) => {
    if (t.voided || (t.docIds?.length && type === 'paystub')) return false
    const side = moneySide(db, t)
    return !!side && side.amount === sign * want && Math.abs(dayGap(date, t.date)) <= (type === 'bill' ? 20 : 5)
  }).sort((a, b) => Math.abs(dayGap(date, a.date)) - Math.abs(dayGap(date, b.date)))
}

export type Target = { txnId?: string; accountId?: string; jobId?: string; scheduleId?: string; categoryId?: string; createCash?: boolean }

/** What recording a reviewed document changes. It enriches existing entries rather than adding a second one. */
export function commitDocument(db: DB, doc: Rec, type: DocType, f: Fields, to: Target): { ops: Op[]; status: string } {
  const ops: Op[] = []
  const missing = missingFields(type, f)
  if (missing.length) throw new Error(`Fill in: ${missing.join(', ')}`)
  const link = (txn: Txn, extra: Partial<Txn> = {}) => ops.push({ c: 'txns', id: txn.id, v: { ...txn, ...extra, docIds: [...new Set([...(txn.docIds ?? []), doc.id])] } })
  const txn = to.txnId ? (db.txns.get(to.txnId) as Txn) : undefined
  let status = 'processed'

  if (type === 'receipt') {
    const items = (f.items ?? []).filter((i: any) => i.name && i.amount)
    const fits = (limit: number) => items.reduce((n: number, i: any) => n + i.amount, 0) <= limit && items.reduce((n: number, i: any) => n + i.amount, 0) >= 0
    if (txn) {
      const side = categorySide(db, txn)!
      link(txn, { postings: txn.postings.map((p) => (p === side && fits(Math.abs(p.amount)) ? { ...p, items } : p)) })
      status = 'matched'
    } else if (to.createCash && to.accountId) {
      const id = uid()
      ops.push({ c: 'txns', id, v: { id, date: f.date, description: f.merchant || 'Receipt', docIds: [doc.id], postings: [
        { accountId: to.accountId, amount: -f.total }, { accountId: to.categoryId || suggest(db, { id, date: f.date, description: f.merchant || 'Receipt', postings: [{ accountId: to.accountId, amount: -f.total }] } as Txn).categoryId, amount: f.total, items: fits(f.total) ? items : [] }] } })
    } else status = 'waiting'
  } else if (type === 'paystub') {
    if (!to.jobId) throw new Error('Choose which job this paystub belongs to')
    const same = list(db, 'paychecks').find((p) => p.jobId === to.jobId && p.payDate === f.payDate && p.gross === f.gross)
    const id = same?.id ?? uid()
    const num = (k: string) => f[k] ?? 0
    ops.push({ c: 'paychecks', id, v: { ...same, id, jobId: to.jobId, payDate: f.payDate, kind: 'regular', gross: f.gross, net: f.net,
      ...Object.fromEntries(['federalTax', 'socialSecurityTax', 'medicareTax', 'stateTax', 'traditional', 'roth', 'employerMatch', 'hsa', 'healthFsa', 'otherPretax', 'waPaidLeave', 'waCares'].map((k) => [k, num(k)])), docIds: [doc.id] } })
    if (txn) { link(txn, { incomeClass: db.jobs.get(to.jobId)?.supplemental ? 'supplemental' : 'baseline' }); status = 'matched' }
  } else if (type === 'bankStatement' || type === 'cardStatement' || type === 'loan') {
    if (!to.accountId) throw new Error('Choose the account this statement belongs to')
    ops.push({ c: 'expected', id: `${to.accountId}|${f.date.slice(0, 7)}`, v: { id: `${to.accountId}|${f.date.slice(0, 7)}`, accountId: to.accountId, month: f.date.slice(0, 7), date: f.date, closingBalance: f.closingBalance, docId: doc.id } })
    if (type !== 'bankStatement') {
      const old = db.debtTerms.get(to.accountId)
      const terms: Rec = {
        aprBp: 0, minimum: 0, dueDay: 1, payInFull: type === 'cardStatement', ...old, id: to.accountId, accountId: to.accountId,
        ...(f.apr ? { aprBp: Math.round(Number(f.apr) * 100) } : {}),
        ...(f.dueDate ? { dueDay: Number(f.dueDate.slice(8)) } : {}),
        ...(type === 'cardStatement' ? { statementDate: f.date, statementBalance: f.closingBalance, statementMinimum: f.minimum ?? 0, statementDue: f.dueDate } : {}),
        ...(type === 'loan' && f.payment ? { minimum: f.payment, escrow: f.escrow ?? 0 } : {}),
      }
      // Terms are saved only when there is a required payment; otherwise the statement is filed and the gap stays visible.
      if (terms.payInFull || (terms.minimum > 0 && (f.apr || old))) ops.push({ c: 'debtTerms', id: to.accountId, v: terms })
    }
  } else if (type === 'retirement') {
    if (!to.accountId) throw new Error('Choose the investment account')
    ops.push({ c: 'valuations', id: `${to.accountId}|${f.date}`, v: { id: `${to.accountId}|${f.date}`, targetId: to.accountId, date: f.date, value: f.value, holdings: [] } })
  } else if (type === 'bill' || type === 'insurance' || type === 'medical') {
    if (txn) { link(txn); status = 'matched' }
    const s = to.scheduleId ? db.schedules.get(to.scheduleId) : undefined
    if (s && f.dueDate && f.amountDue != null) ops.push({ c: 'schedules', id: s.id, v: { ...s, bills: [...(s.bills ?? []).filter((b: any) => b.dueDate !== f.dueDate), { dueDate: f.dueDate, amount: f.amountDue }] } })
    else if (!txn && f.dueDate && f.amountDue) {
      const id = uid()
      ops.push({ c: 'schedules', id, v: { id, name: f.provider || 'Bill', kind: 'bill', every: 'once', amount: f.amountDue, firstDate: f.dueDate, confirmed: true, variable: false, bills: [], docIds: [doc.id] } })
    }
  }
  ops.push({ c: 'documents', id: doc.id, v: { ...doc, type, fields: f, status, linkedTxn: txn?.id ?? null, processedAt: new Date().toISOString() } })
  return { ops, status }
}

/** Undoes what a recorded document added. */
export function reverseDocument(db: DB, docId: string): Op[] {
  const doc = db.documents.get(docId)
  if (!doc) return []
  const ops: Op[] = []
  for (const t of list(db, 'txns') as Txn[]) if (t.docIds?.includes(docId)) {
    const createdHere = doc.type === 'receipt' && !doc.linkedTxn
    ops.push({ c: 'txns', id: t.id, v: createdHere ? null : { ...t, docIds: t.docIds.filter((d) => d !== docId), postings: doc.type === 'receipt' ? t.postings.map((p) => ({ ...p, items: [] })) : t.postings } })
  }
  for (const c of ['paychecks', 'schedules'] as const) for (const r of list(db, c)) if (r.docIds?.includes(docId)) ops.push({ c, id: r.id, v: null })
  for (const r of list(db, 'expected')) if (r.docId === docId) ops.push({ c: 'expected', id: r.id, v: null })
  if (doc.type === 'retirement') { const id = [...db.valuations.values()].find((v) => v.date === doc.fields?.date && v.value === doc.fields?.value)?.id; if (id) ops.push({ c: 'valuations', id, v: null }) }
  ops.push({ c: 'documents', id: docId, v: { ...doc, status: 'reversed' } })
  return ops
}

/** Months in the last year with no statement and no transactions, per account. */
export function coverage(db: DB, today: string) {
  const months = Array.from({ length: 12 }, (_, i) => addDays(today.slice(0, 7) + '-15', -30 * (12 - i)).slice(0, 7))
  return list(db, 'accounts').filter((a) => ['checking', 'savings', 'creditCard'].includes(a.subtype) && !a.closed).map((a) => {
    const have = new Set<string>()
    for (const t of list(db, 'txns') as Txn[]) if (!t.voided && t.postings.some((p) => p.accountId === a.id && !t.postings.some((q) => q.accountId === 'opening-balances'))) have.add(t.date.slice(0, 7))
    for (const e of list(db, 'expected')) if (e.accountId === a.id) have.add(e.month)
    const first = [...have].sort()[0]
    return { account: a, months: months.map((m) => ({ month: m, has: have.has(m), expected: !!first && m >= first })), missing: months.filter((m) => first && m > first && !have.has(m)) }
  })
}

export { merchantKey }
