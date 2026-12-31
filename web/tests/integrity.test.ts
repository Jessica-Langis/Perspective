// Defects found in the December audit, each as the household would meet it. All invented.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadEngine } from '../src/engine.ts'
import { DEFAULT_ACCOUNTS, emptyDB, type DB, type Op, type Txn } from '../src/data/model.ts'
import { facts } from '../src/logic/analytics.ts'
import { loanCategory } from '../src/logic/loans.ts'
import { batches, mergeOps, travelOps } from '../src/logic/merge.ts'
import { fixedOps, isTravel, merchantKey, suggest } from '../src/logic/rules.ts'
import { answerOps, linkOps, possibleTransfers, transferPairs } from '../src/logic/transfers.ts'
import { unknownLoans } from '../src/logic/loans.ts'
import { detailOf } from '../src/logic/detail.ts'
import { createStore, memoryBackend } from '../src/data/store.ts'
import { ledger, period } from '../src/logic/spending.ts'
import { spendingFindings } from '../src/logic/findings.ts'
import { progress } from '../src/logic/intentions.ts'
import { irregular, moved } from '../src/logic/reviewsteps.ts'
import { clearReversedOps, importOps, imports, reverseOps, previewImport, type Mapping } from '../src/logic/importer.ts'
import { autoCategory, autoSortOps, sortGroups } from '../src/logic/sort.ts'
import { ruleOps, sameEntries, sameRule, turned } from '../src/logic/debtpay.ts'
import { markOps, subscriptions, summary } from '../src/logic/subscriptions.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))
const run = (db: DB, ops: Op[]) => ops.forEach((o) => { if (o.v) db[o.c].set(o.id, o.v as any); else db[o.c].delete(o.id) })
const map: Mapping = { skipLines: 1, date: 0, dateFormat: 'yearMonthDay', description: 1, amount: 2, flipSign: false }
let n = 0
function house() {
  const db = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, { ...a })
  for (const [id, name, kind, subtype] of [['chk', 'Checking', 'asset', 'checking'], ['sav', 'Savings', 'asset', 'savings'], ['card', 'Chase card', 'liability', 'creditCard'], ['per', 'Lakeside loan', 'liability', 'loan']])
    db.accounts.set(id, { id, name, kind, subtype, necessity: '', closed: false } as any)
  const txn = (description: string, from: string, amount: number, to: string, extra: object = {}, date = '2026-12-05') => {
    const t = { id: `x${++n}`, date, description, postings: [{ accountId: from, amount }, { accountId: to, amount: -amount }], ...extra } as Txn
    db.txns.set(t.id, t); return t
  }
  const draft = (description: string, amount: number, from = 'chk') => ({ id: 'd', date: '2026-12-10', description, postings: [{ accountId: from, amount }, { accountId: amount < 0 ? 'uncategorized-expense' : 'pay', amount: -amount }] }) as Txn
  const row = (account: string, description: string, amount: string) => previewImport(db, account, `Date,Description,Amount\n2026-12-06,${description},${amount}`, map)[0]
  return { db, txn, draft, row }
}

describe('loans', () => {
  it('a loan whose purpose is unknown is not called Financial', () => {
    const h = house()
    expect(loanCategory(h.db, 'per')).toBe('')
    h.txn('Lakeside payment', 'chk', -20_000, 'per')
    const rows = facts(h.db, merchantKey)
    expect(rows.map((r) => [r.categoryId, r.amount])).toEqual([['uncategorized-expense', 20_000]])
  })
  it('principal and interest stay distinguishable', () => {
    const h = house()
    h.db.accounts.set('per', { ...h.db.accounts.get('per')!, name: 'Car loan' })
    h.db.txns.set('p', { id: 'p', date: '2026-12-05', description: 'Loan', postings: [{ accountId: 'chk', amount: -30_000 }, { accountId: 'per', amount: 25_000 }, { accountId: 'taxes', amount: 5_000 }] } as any)
    expect(facts(h.db, merchantKey).map((r) => [r.categoryId, r.amount, r.tags]).sort()).toEqual([['transport', 25_000, 'loan principal'], ['transport', 5_000, 'loan interest']])
  })
})

describe('transfers', () => {
  it('a transfer to somebody else is not silently left out', () => {
    const h = house()
    expect(suggest(h.db, h.draft('Online transfer to Jordan Lee', -5000)).categoryId).not.toBe('transfer')
    expect(suggest(h.db, h.draft('Online transfer to SAV 1234', -5000)).categoryId).toBe('transfer')
    expect(suggest(h.db, h.draft('Online transfer', -5000)).categoryId).toBe('transfer')
  })
  it('an unrelated deposit of the same amount does not absorb an expense', () => {
    const h = house()
    h.txn('Autopay electric bill', 'chk', -10_000, 'housing')
    expect(h.row('sav', 'Birthday gift', '100.00').status).toBe('new')
  })
  it('the two sides of a transfer are still matched', () => {
    const h = house()
    h.txn('Online transfer to SAV', 'chk', -10_000, 'transfer')
    expect(h.row('sav', 'Transfer from checking', '100.00').status).toBe('transfer')
  })
  it('a card payment reaches the card it pays', () => {
    const h = house()
    h.db.txns.set('open-card', { id: 'open-card', date: '2026-11-01', description: 'Opening', postings: [{ accountId: 'card', amount: -90_000 }, { accountId: 'opening-balances', amount: 90_000 }] } as any)
    expect(h.row('chk', 'Payment to Chase card', '-400.00').txn!.postings[1]).toMatchObject({ accountId: 'card', amount: 40_000 })
  })
})

describe('categorisation', () => {
  it('what the owner corrected outranks a built-in payee', () => {
    const h = house()
    h.txn('Amazon Fresh', 'chk', -4000, 'groceries', { locked: true }); h.txn('Amazon Fresh', 'chk', -5000, 'groceries', { locked: true })
    const later = h.txn('Amazon Fresh', 'chk', -6000, 'uncategorized-expense')
    run(h.db, fixedOps(h.db))
    expect((h.db.txns.get(later.id) as Txn).postings[1].accountId).not.toBe('shopping')
    expect(autoCategory(h.db, h.draft('Amazon Fresh', -100))).toBe('groceries')
  })
  it('a refund comes off what was bought, and a reimbursement is not pay', () => {
    const h = house()
    expect(suggest(h.db, h.draft('Target refund', 2500)).categoryId).toBe('shopping')
    expect(suggest(h.db, h.draft('Acme expense reimbursement', 2500)).categoryId).toBe('reimbursement')
    expect(suggest(h.db, h.draft('State tax refund', 2500)).categoryId).toBe('pay')
  })
  it('a person-to-person app says nothing about what was bought', () => {
    const h = house()
    h.txn('Venmo', 'chk', -4000, 'dining'); h.txn('Venmo', 'chk', -5000, 'dining')
    expect(autoCategory(h.db, h.draft('Venmo', -100))).toBe('')
  })
  it('two different payees sharing a first word are not confused', () => {
    const h = house()
    h.txn('Harbor Lane Books', 'chk', -4000, 'shopping'); h.txn('Harbor Lane Books', 'chk', -5000, 'shopping')
    expect(autoCategory(h.db, h.draft('Harbor Vet Supply Co', -100))).not.toBe('shopping')
  })
})

describe('migrations', () => {
  it('Travel moves only the tagged part of a split', () => {
    const h = house()
    h.db.accounts.set('travel', { ...h.db.accounts.get('travel')!, closed: true })
    h.db.txns.set('s', { id: 's', date: '2026-12-01', description: 'Big Store', postings: [{ accountId: 'chk', amount: -30 }, { accountId: 'shopping', amount: 10, tags: ['travel'] }, { accountId: 'shopping', amount: 20, tags: ['gifts and giving'] }] } as any)
    run(h.db, travelOps(h.db, isTravel))
    expect((h.db.txns.get('s') as Txn).postings.map((p) => p.accountId)).toEqual(['chk', 'travel', 'shopping'])
  })
  it('Travel finishes after an interruption', () => {
    const h = house()
    h.db.accounts.set('travel', { ...h.db.accounts.get('travel')!, closed: true })
    for (let i = 0; i < 3; i++) h.txn('Trip', 'chk', -10, 'shopping', {})
    ;[...h.db.txns.values()].forEach((t: any) => { t.postings[1].tags = ['travel'] })
    run(h.db, travelOps(h.db, isTravel).slice(0, 2))
    run(h.db, travelOps(h.db, isTravel))
    expect([...h.db.txns.values()].map((t: any) => t.postings[1].accountId)).toEqual(['travel', 'travel', 'travel'])
  })
  it('targets are not added twice when the move is interrupted among them', () => {
    const h = house()
    h.db.accounts.set('gifts', { id: 'gifts', name: 'Gifts', kind: 'expense' } as any)
    for (const [c, v] of [['shopping', 100], ['gifts', 20]] as const) h.db.targets.set(`${c}|`, { id: `${c}|`, categoryId: c, fromMonth: '', amount: v } as any)
    // Saved in pieces of one, as if the connection dropped right after the first piece with targets.
    const parts = batches(mergeOps(h.db), 1)
    run(h.db, parts.slice(0, parts.findIndex((p) => p[0].c === 'targets') + 1).flat())
    run(h.db, mergeOps(h.db))
    expect([...h.db.targets.values()].map((t) => t.amount)).toEqual([120])
  })
})

describe('subscriptions', () => {
  const monthly = (h: ReturnType<typeof house>, who: string, cents: number, months: string[]) => months.forEach((m) => h.txn(who, 'chk', -cents, 'subscriptions', {}, `2026-${m}-03`))
  it('old records do not make everything look cancelled', () => {
    const h = house(); monthly(h, 'Netflix', 1500, ['06', '07', '08'])
    expect(subscriptions(h.db, '2026-12-30')[0].stopped).toBe(false)
  })
  it('a manual one inside a bundled charge is not added again', () => {
    const h = house(); monthly(h, 'Amazon', 2500, ['10', '11', '12'])
    const all = subscriptions(h.db, '2026-12-30')
    expect(summary(all, [{ id: 'a', name: 'Audio books', amount: 1500, cadence: 'monthly', via: 'Amazon' }]).yearly).toBe(30_000)
  })
})

describe('linking transfers already imported', () => {
  it('links a clear pair once, leaves ambiguous ones, and gives back a side when its import is undone', () => {
    const h = house()
    const out = h.txn('Online transfer to SAV', 'chk', -10_000, 'transfer', { print: 'a' })
    const into = h.txn('Transfer from checking', 'sav', 10_000, 'pay', { print: 'b', batchId: 'b1' })
    h.txn('Electric bill', 'chk', -7_000, 'housing'); h.txn('Gift', 'sav', 7_000, 'pay')
    expect(transferPairs(h.db).map((p) => [p.out.id, p.in.id])).toEqual([[out.id, into.id]])
    run(h.db, linkOps(h.db, transferPairs(h.db)))
    expect((h.db.txns.get(out.id) as Txn).postings.map((p) => [p.accountId, p.amount])).toEqual([['chk', -10_000], ['sav', 10_000]])
    expect((h.db.txns.get(into.id) as Txn).voided).toBe(true)
    expect(transferPairs(h.db)).toEqual([])
    h.db.batches.set('b1', { id: 'b1', merged: [], reversed: false } as any)
    run(h.db, reverseOps(h.db, 'b1'))
    expect((h.db.txns.get(out.id) as Txn).postings[1].accountId).toBe('transfer')
  })
  it('asks about a one-sided transfer and remembers the answer', () => {
    const h = house()
    const t = h.txn('Transfer from J Lee', 'chk', 5_000, 'pay')
    expect(possibleTransfers(h.db).map((x) => x.id)).toEqual([t.id])
    run(h.db, answerOps(h.db, [t], false))
    expect(possibleTransfers(h.db)).toEqual([])
  })
})

describe('undo, progress and yearly costs', () => {
  it('a large Auto-sort is undone in one step', async () => {
    const store = createStore(memoryBackend([...DEFAULT_ACCOUNTS.map((a) => ({ c: 'accounts' as const, id: a.id, v: a }))]))
    await store.load()
    const ops = Array.from({ length: 230 }, (_, i) => ({ c: 'projects' as const, id: `p${i}`, v: { id: `p${i}`, name: 'x' } }))
    await store.applyAll(ops, 'Many')
    expect(store.db.projects.size).toBe(230)
    await store.undo()
    expect([store.db.projects.size, store.undoLabel]).toEqual([0, ''])
  })
  it('says when a saving was offset elsewhere', () => {
    const h = house()
    for (const [m, dining, shop] of [['06', 30_000, 5_000], ['07', 30_000, 5_000], ['08', 30_000, 5_000], ['09', 10_000, 30_000], ['10', 10_000, 30_000]] as const) {
      h.txn('Cafe', 'chk', -dining, 'dining', {}, `2026-${m}-05`); h.txn('Shop', 'chk', -shop, 'shopping', {}, `2026-${m}-25`)
    }
    const l = ledger(h.db, { recurring: [] }, '2026-11-10')
    const p = progress(l, { id: 'category-dining', kind: 'category', category: 'dining', since: '2026-09' })
    expect(p.summary).toMatch(/below the earlier average for 2 months/)
    expect(p.summary).toMatch(/the total did not fall/)
  })
  it('a yearly cost shows what each month still needs', () => {
    const h = house()
    h.db.planned.set('ins', { id: 'ins', label: 'Insurance renewal', amount: 60_000, dueDate: '2027-06-01', categoryId: 'transport' } as any)
    expect(irregular(h.db, '2026-12-30')).toMatchObject([{ left: 60_000, perMonth: 10_000 }])
  })
  it('a dismissed charge is not counted, and a yearly one says when it renews', () => {
    const h = house()
    h.txn('Photo plan', 'chk', -12_000, 'subscriptions', {}, '2025-12-20'); h.txn('Photo plan', 'chk', -12_000, 'subscriptions', {}, '2026-12-20')
    const [s] = subscriptions(h.db, '2026-12-30')
    expect([s.cadence, s.next, summary([s]).monthly]).toEqual(['yearly', '2027-12-20', 1000])
    run(h.db, markOps(h.db, s.id, 'no'))
    expect(summary(subscriptions(h.db, '2026-12-30')).count).toBe(0)
  })
  it('shows small rises in recurring extras together', () => {
    const h = house()
    for (const m of ['07', '08', '09', '10', '11']) for (const [who, c] of [['Stream One', 1000], ['Stream Two', 1200], ['Stream Three', 800]] as const) h.txn(who, 'chk', -(m === '11' ? c + 1200 : c), 'subscriptions', {}, `2026-${m}-03`)
    const a = { recurring: [], cash: { events: [], duplicates: [] }, plan: { debts: [], chosen: { goals: [], payoffs: [] } }, taxReserve: { totalGap: 0 } }
    const l = ledger(h.db, a, '2026-12-10')
    const found = spendingFindings(h.db, l, '2026-12-10', period(l, '2026-11'), a).find((i) => i.id === 'creep-2026-11')
    expect(found?.title).toBe('Recurring extras rose $36 across 3 payees')
  })
  it('an empty review skips the new steps', () => {
    const h = house()
    const a = { cash: { events: [], duplicates: [] }, wealth: { lines: [] }, recurring: [], guidance: { dimensions: [] }, taxReserve: { totalGap: 0 }, plan: {}, dataGaps: [] }
    expect(irregular(h.db, '2026-12-30')).toEqual([])
    expect([transferPairs(h.db), possibleTransfers(h.db), unknownLoans(h.db).filter((x) => x.id !== 'per')]).toEqual([[], [], []])
    expect(moved(h.db, a, '2026-12-30')).toEqual([])
  })
  it('detail follows the payee, and a tag wins', () => {
    expect([detailOf('transport', 'Chevron 123'), detailOf('transport', 'Chevron 123', ['boat']), detailOf('housing', 'Loan', ['loan principal'])]).toEqual(['Fuel', 'Boat', 'Loan payments'])
  })
})

describe('clearing reversed imports', () => {
  it('marks the file when an import is reversed, then removes only reversed records', () => {
    const h = house()
    h.db.batches.set('b1', { id: 'b1', merged: [], reversed: false } as any); h.db.batches.set('b2', { id: 'b2', merged: [], reversed: false } as any)
    h.db.documents.set('d1', { id: 'd1', batchId: 'b1', status: 'processed' } as any); h.db.documents.set('d2', { id: 'd2', batchId: 'b2', status: 'processed' } as any)
    h.txn('Kept', 'chk', -100, 'dining', { batchId: 'b2' }); h.txn('Gone', 'chk', -100, 'dining', { batchId: 'b1' })
    run(h.db, reverseOps(h.db, 'b1'))
    expect(h.db.documents.get('d1')!.status).toBe('reversed')
    run(h.db, clearReversedOps(h.db))
    expect([[...h.db.batches.keys()], [...h.db.documents.keys()], h.db.txns.size]).toEqual([['b2'], ['d2'], 1])
  })
})

describe('a long savings statement', () => {
  it('keeps every saved record small enough, and still reverses completely', () => {
    const h = house()
    const lines: string[] = []
    for (let i = 0; i < 200; i++) {
      h.txn(`Online transfer to SAV reference ${i}`, 'chk', -(1000 + i), 'transfer', { print: `p${i}`, memo: 'x'.repeat(200) })
      lines.push(`2026-12-06,Transfer from checking,${((1000 + i) / 100).toFixed(2)}`)
    }
    const rows = previewImport(h.db, 'sav', `Date,Description,Amount\n${lines.join('\n')}`, map)
    expect(rows.filter((r) => r.status === 'transfer')).toHaveLength(200)
    const ops = importOps(h.db, 'sav', 's.csv', rows, '', map, '2026-12-31')
    expect(Math.max(...ops.map((o) => JSON.stringify(o.v).length))).toBeLessThan(45_000)
    run(h.db, ops)
    expect(imports(h.db)).toHaveLength(1)
    run(h.db, reverseOps(h.db, imports(h.db)[0].id))
    expect([...h.db.txns.values()].every((t: any) => t.postings[1].accountId === 'transfer')).toBe(true)
    run(h.db, clearReversedOps(h.db))
    expect(h.db.batches.size).toBe(0)
  })
})

describe('recurring loan payments worded as withdrawals', () => {
  const setup = () => {
    const h = house()
    h.db.accounts.set('boat', { id: 'boat', name: 'Boat', kind: 'liability', subtype: 'loan', closed: false } as any)
    const w = (memo: string, cents = 43_779) => h.txn('WITHDRAWAL', 'chk', -cents, 'uncategorized-expense', { memo })
    return { ...h, w }
  }
  const rule = { id: 'r', contains: 'to sample person', categoryId: 'boat', accountId: 'chk', min: 43_779, max: 43_779, priority: 1, enabled: true, source: 'learned' as const }

  it('files the same words and exact amount as payments, and nothing else', () => {
    const h = setup()
    const a = h.w('To SAMPLE PERSON XXXXXX0000 Loan 01'), other = h.w('To SAMPLE PERSON XXXXXX0000 Loan 01', 5_000), cash = h.w('Cash at branch')
    run(h.db, ruleOps(h.db, rule))
    const to = (id: string) => (h.db.txns.get(id) as Txn).postings.map((p) => p.accountId)
    expect([to(a.id), to(other.id), to(cash.id)]).toEqual([['chk', 'boat'], ['chk', 'uncategorized-expense'], ['chk', 'uncategorized-expense']])
    expect(facts(h.db, merchantKey).filter((f) => f.categoryId === 'transport').map((f) => f.amount)).toEqual([43_779])
  })
  it('Auto-sort and imports follow the rule', () => {
    const h = setup()
    h.db.rules.set('r', rule as any)
    h.w('To SAMPLE PERSON XXXXXX0000 Loan 01')
    expect(autoSortOps(h.db).map((o) => (o.v as Txn).postings[1].accountId)).toEqual(['boat'])
    const row = previewImport(h.db, 'chk', 'Date,Description,Amount,Memo\n2026-12-20,WITHDRAWAL,-437.79,To SAMPLE PERSON Loan 01', { ...map, memo: 3 })[0]
    expect(row.txn!.postings[1]).toMatchObject({ accountId: 'boat', amount: 43_779 })
  })
  it('one bare withdrawal says nothing about the next', () => {
    const h = setup()
    h.txn('WITHDRAWAL', 'chk', -4000, 'dining', { locked: true }); h.txn('WITHDRAWAL', 'chk', -5000, 'dining', { locked: true })
    expect(autoCategory(h.db, h.draft('WITHDRAWAL', -100))).toBe('')
    expect(sortGroups(h.db)).toEqual([])
  })
})

describe('every entry with this exact amount and wording', () => {
  it('takes hand-set ones too, leaves other loans and amounts, and files later ones', () => {
    const h = house()
    const w = (loan: string, cents: number, to = 'uncategorized-expense', more: object = {}) => h.txn('WITHDRAWAL', 'chk', -cents, to, { memo: `To SAMPLE PERSON XXXXXX0000 Loan ${loan}`, ...more })
    h.db.accounts.set('rv', { id: 'rv', name: 'RV', kind: 'liability', subtype: 'loan', closed: false } as any)
    const first = w('04', 67_247), hand = w('04', 67_247, 'dining', { locked: true }), plain = w('04', 67_247)
    w('01', 67_247); w('04', 5_000)
    expect(sameEntries(h.db, first as Txn).map((t) => t.id).sort()).toEqual([hand.id, plain.id].sort())
    h.db.rules.set('r', sameRule(h.db, first as Txn, 'rv') as any)
    const later = h.draft('WITHDRAWAL', -67_247)
    later.memo = 'To SAMPLE PERSON XXXXXX0000 Loan 04'
    expect(autoCategory(h.db, later)).toBe('rv')
    later.memo = 'To SAMPLE PERSON XXXXXX0000 Loan 01'
    expect(autoCategory(h.db, later)).not.toBe('rv')
  })
})

describe('entries recorded the wrong way round', () => {
  it('turn round with their category, keeping both sides balanced', () => {
    const h = house()
    const wrong = h.txn('WITHDRAWAL', 'chk', 43_779, 'pay', { incomeClass: 'baseline' })
    const out = turned(h.db, wrong as Txn)!
    expect(out.postings.map((p) => [p.accountId, p.amount])).toEqual([['chk', -43_779], ['uncategorized-expense', 43_779]])
    expect(turned(h.db, out)!.postings[1].accountId).toBe('uncategorized-income')
  })
})
