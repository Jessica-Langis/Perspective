// The Explore workspace: one row per category posting. Transfers have no
import { loanPayment } from './loans.ts'
import { detailOf } from './detail.ts'
// category posting and receipt items describe a row without adding to it, so
// neither can be counted twice.
import { list, type DB, type Txn } from '../data/model.ts'
import { addDays } from '../data/format.ts'

export type Fact = {
  txnId: string; categoryId: string; date: string; month: string; quarter: string; year: string; flow: 'Spending' | 'Income'
  category: string; necessity: string; merchant: string; account: string; accountType: string; member: string
  employer: string; incomeClass: string; project: string; tags: string; detail: string; recurring: string; documented: string; amount: number; items: { name: string; amount: number }[]
}

export const DIMENSIONS: [keyof Fact, string][] = [
  ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year'], ['category', 'Category'], ['detail', 'Detail'], ['necessity', 'Necessity'], ['merchant', 'Merchant'],
  ['account', 'Account'], ['accountType', 'Account type'], ['flow', 'Income or spending'], ['incomeClass', 'Income kind'], ['employer', 'Employer'],
  ['member', 'Household member'], ['project', 'Project'], ['tags', 'Tags'], ['recurring', 'Recurring'], ['documented', 'Has document'],
]

export function facts(db: DB, merchantOf: (d: string) => string, recurringNames: string[] = []): Fact[] {
  const rec = new Set(recurringNames.map((n) => merchantOf(n)))
  const out: Fact[] = []
  // What a payer's money was last said to be, so one correction also covers the rest from them.
  const told = new Map<string, string>()
  for (const t of (list(db, 'txns') as Txn[]).filter((x) => !x.voided && x.incomeClass).sort((a, b) => a.date.localeCompare(b.date))) {
    const key = merchantOf(t.description)
    if (key) told.set(key, t.incomeClass!)
  }
  for (const t of list(db, 'txns') as Txn[]) {
    if (t.voided) continue
    const money = t.postings.map((p) => db.accounts.get(p.accountId)).find((a) => a && (a.kind === 'asset' || a.kind === 'liability'))
    const key = merchantOf(t.description)
    const merchant = key ? key.replace(/\b\w/g, (c) => c.toUpperCase()) : t.description
    // A loan payment counts in full, under what the loan is for: the principal as well
    // as the interest.
    const loan = loanPayment(db, t)
    const postings = loan ? [...t.postings.filter((p) => db.accounts.get(p.accountId)?.kind !== 'expense' || p.accountId !== 'taxes'),
      { accountId: loan.categoryId, amount: loan.principal, tags: [loan.rated ? 'loan principal' : 'loan payment, interest unknown'] } as (typeof t.postings)[number],
      ...(loan.interest ? [{ accountId: loan.categoryId, amount: loan.interest, tags: ['loan interest'] } as (typeof t.postings)[number]] : [])] : t.postings
    for (const p of postings) {
      const c = db.accounts.get(p.accountId)
      if (!c || (c.kind !== 'expense' && c.kind !== 'income')) continue
      const income = c.kind === 'income'
      const job = income ? list(db, 'jobs').find((j) => t.description.toLowerCase().includes(String(j.employer).toLowerCase())) : undefined
      const employer = job?.employer as string | undefined
      out.push({
        txnId: t.id, categoryId: p.accountId, date: t.date, month: t.date.slice(0, 7), quarter: `${t.date.slice(0, 4)} Q${Math.ceil(Number(t.date.slice(5, 7)) / 3)}`, year: t.date.slice(0, 4),
        flow: income ? 'Income' : 'Spending', category: c.name, necessity: c.necessity || (income ? 'Income' : 'Unclassified'), merchant,
        account: money?.name ?? 'None', accountType: money?.subtype || 'other', member: t.member || 'Household',
        employer: employer ?? (income ? 'Other' : 'Not income'),
        // Regular pay only when something says so: the entry, a job's name, or an earlier answer for this payer.
        incomeClass: income ? t.incomeClass || (p.accountId === 'reimbursement' ? 'reimbursement' : job ? (job.supplemental ? 'supplemental' : 'baseline')
          : told.get(key) ?? (/\b(interest|dividend)/i.test(t.description) ? 'other' : 'unconfirmed')) : 'Not income',
        project: (t.projectId && db.projects.get(t.projectId)?.name) || 'No project', tags: p.tags?.join(', ') || 'No tag', detail: detailOf(p.accountId, t.description, p.tags), recurring: rec.has(key) ? 'Recurring' : 'Other',
        documented: t.docIds?.length ? 'Documented' : 'No document', amount: income ? -p.amount : p.amount, items: p.items ?? [],
      })
    }
  }
  return out
}

export type Filters = { from?: string; to?: string; search?: string; pick: Partial<Record<keyof Fact, string[]>>; skipOneOff?: boolean }

export function filter(rows: Fact[], f: Filters, except?: keyof Fact) {
  const q = f.search?.trim().toLowerCase()
  // "One-off" means a payee seen only once with an unusually large amount.
  let oneOff = new Set<string>()
  if (f.skipOneOff) {
    const count = new Map<string, number>()
    for (const r of rows) count.set(r.merchant, (count.get(r.merchant) ?? 0) + 1)
    oneOff = new Set(rows.filter((r) => r.flow === 'Spending' && count.get(r.merchant) === 1 && r.amount >= 50000).map((r) => r.txnId))
  }
  return rows.filter((r) =>
    (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to) && !oneOff.has(r.txnId) &&
    (!q || `${r.merchant} ${r.category} ${r.account} ${r.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(q)) &&
    Object.entries(f.pick).every(([k, v]) => k === except || !v?.length || v.includes(String(r[k as keyof Fact]))))
}

export const rolling = (today: string, days: number) => ({ from: addDays(today, -days + 1), to: today })

export const MEASURES = {
  spending: 'Total spending', income: 'Total income', net: 'Net cash flow', count: 'Transactions', average: 'Average amount',
  savingsRate: 'Savings rate', discretionary: 'Discretionary share', supplemental: 'Supplemental income',
} as const
export type Measure = keyof typeof MEASURES
export const isPercent = (m: Measure) => m === 'savingsRate' || m === 'discretionary'

/** Money in cents; rates in basis points; null when the rate has no base. */
export function measure(rows: Fact[], m: Measure): number | null {
  let spend = 0, income = 0, disc = 0, supp = 0
  const txns = new Set<string>()
  for (const r of rows) {
    txns.add(r.txnId)
    if (r.flow === 'Spending') { spend += r.amount; if (r.necessity === 'discretionary') disc += r.amount }
    else { income += r.amount; if (r.incomeClass === 'supplemental') supp += r.amount }
  }
  switch (m) {
    case 'spending': return spend
    case 'income': return income
    case 'net': return income - spend
    case 'count': return txns.size
    case 'average': return txns.size ? Math.round(rows.reduce((n, r) => n + Math.abs(r.amount), 0) / txns.size) : null
    case 'savingsRate': return income > 0 ? Math.round(((income - spend) * 10000) / income) : null
    case 'discretionary': return spend > 0 ? Math.round((disc * 10000) / spend) : null
    case 'supplemental': return supp
  }
}

export function group(rows: Fact[], dim: keyof Fact) {
  const out = new Map<string, Fact[]>()
  for (const r of rows) { const k = String(r[dim]); (out.get(k) ?? out.set(k, []).get(k)!).push(r) }
  return out
}

const TIME: (keyof Fact)[] = ['month', 'quarter', 'year']

export function pivot(rows: Fact[], rowDim: keyof Fact, colDim: keyof Fact | '', m: Measure, top = 0) {
  const cols = colDim ? [...new Set(rows.map((r) => String(r[colDim])))].sort() : []
  let body = [...group(rows, rowDim)].map(([key, rs]) => ({
    key, total: measure(rs, m),
    cells: cols.map((c) => { const sub = rs.filter((r) => String(r[colDim as keyof Fact]) === c); return sub.length ? measure(sub, m) : null }),
  }))
  body.sort(TIME.includes(rowDim) ? (a, b) => a.key.localeCompare(b.key) : (a, b) => (b.total ?? -Infinity) - (a.total ?? -Infinity))
  if (top > 0) body = body.slice(0, top)
  return { cols, body, total: measure(rows, m) }
}

/** Prices are compared only between items with the same name. */
export function priceHistory(rows: Fact[]) {
  const by = new Map<string, { date: string; merchant: string; amount: number }[]>()
  for (const r of rows) for (const i of r.items) {
    if (i.amount <= 0) continue
    const k = i.name.toLowerCase().replace(/\s+/g, ' ').trim()
    ;(by.get(k) ?? by.set(k, []).get(k)!).push({ date: r.date, merchant: r.merchant, amount: i.amount })
  }
  return [...by].map(([name, buys]) => ({ name, buys: buys.sort((a, b) => a.date.localeCompare(b.date)) })).sort((a, b) => b.buys.length - a.buys.length)
}
