import { backupText } from '../src/data/format.ts'
import { annualGross, monthlyFrom, openingBalance, perPeriod } from '../src/logic/pay.ts'
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { list, type Txn } from '../src/data/model.ts'
import { demoStore } from './engine.test.ts'
import { detectMapping, previewImport, importOps, reverseOps } from '../src/logic/importer.ts'
import { suggest, applyRule, preview, merchantKey, type Rule } from '../src/logic/rules.ts'
import { classify, extract, commitDocument, reverseDocument, candidates } from '../src/logic/documents.ts'
import { redactText, findSensitive, sensitiveBoxes } from '../src/logic/redact.ts'
import { facts, filter, measure, pivot } from '../src/logic/analytics.ts'
import { exportData, readExport, restoreOps } from '../src/logic/backup.ts'
import { toCsv } from '../src/data/format.ts'

const TODAY = '2026-12-27'
beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const CSV = 'Date,Description,Amount\n12/02/2026,SUNRISE BOOKSHOP #4,-31.00\n12/03/2026,SUNRISE BOOKSHOP #9,-12.00\n12/04/2026,"=HYPERLINK(1)",-1.00\nnot a date,BROKEN,5\n'
const run = async (s: Awaited<ReturnType<typeof demoStore>>, text = CSV) => {
  const { mapping, header } = detectMapping(engine('csvSample', { text }))
  const rows = previewImport(s.db, 'chk', text, mapping)
  return { rows, ops: importOps(s.db, 'chk', 'test.csv', rows, header, mapping, TODAY) }
}

describe('statement import', () => {
  it('adds once, reports bad rows, and reverses', async () => {
    const s = await demoStore()
    const before = s.db.txns.size
    const first = await run(s)
    expect(first.rows.map((r) => r.status)).toEqual(['new', 'new', 'new', 'error'])
    await s.apply(first.ops, 'import')
    expect(s.db.txns.size).toBe(before + 3)
    expect((await run(s)).rows.filter((r) => r.status === 'duplicate')).toHaveLength(3)
    const batch = list(s.db, 'batches').find((b) => b.fileName === 'test.csv')!
    await s.apply(reverseOps(s.db, batch.id), 'reverse')
    expect(s.db.txns.size).toBe(before)
  })
})

describe('learning', () => {
  it('applies a rule to history without replacing hand corrections', async () => {
    const s = await demoStore()
    await s.apply((await run(s)).ops, 'import')
    const books = () => (list(s.db, 'txns') as Txn[]).filter((t) => merchantKey(t.description) === 'sunrise bookshop')
    const [a, b] = books()
    await s.apply([{ c: 'txns', id: a.id, v: { ...a, locked: true } }], 'lock')
    const rule: Rule = { id: 'r1', contains: 'sunrise bookshop', categoryId: 'dining', priority: 1, enabled: true, source: 'learned' }
    expect(preview(s.db, rule).map((x) => x.before.id)).toEqual([b.id])
    expect(applyRule(s.db, rule, books().find((t) => t.locked)!)).toBeNull()
    await s.apply([{ c: 'rules', id: rule.id, v: rule }], 'rule')
    expect(suggest(s.db, { ...b, id: 'new' }).categoryId).toBe('dining')
  })
})

const STUB = 'Earnings Statement\nPay Date 12/15/2026\nGross Pay 3,200.00\nFederal Income Tax 310.00\nSocial Security 198.40\nMedicare 46.40\nNet Pay 2,389.20'
const RECEIPT = 'MAPLE HARDWARE\n12/20/2026\nWood screws 8.49\nHinge 12.99\nSUBTOTAL 21.48\nTAX 1.94\nTOTAL 23.42\nVISA\nTHANK YOU'

describe('documents', () => {
  it('reads a paystub into a paycheck and takes it back', async () => {
    const s = await demoStore()
    expect(classify(STUB).type).toBe('paystub')
    const f = extract('paystub', STUB)
    expect(f.gross).toBe(320000)
    expect(f.net).toBe(238920)
    const before = s.db.paychecks.size
    const job = list(s.db, 'jobs')[0].id
    await s.apply(commitDocument(s.db, { id: 'd1', name: 'stub' }, 'paystub', f, { jobId: job }).ops, 'doc')
    await s.apply(commitDocument(s.db, { id: 'd1', name: 'stub' }, 'paystub', f, { jobId: job }).ops, 'again')
    expect(s.db.paychecks.size).toBe(before + 1)
    await s.apply(reverseDocument(s.db, 'd1'), 'reverse')
    expect(s.db.paychecks.size).toBe(before)
  })
  it('never counts a receipt twice', async () => {
    const s = await demoStore()
    const f = extract('receipt', RECEIPT)
    expect(f.total).toBe(2342)
    await s.apply([{ c: 'txns', id: 'card', v: { id: 'card', date: '2026-12-20', description: 'MAPLE HARDWARE', postings: [{ accountId: 'visa', amount: -2342 }, { accountId: 'uncategorized-expense', amount: 2342 }] } }], 'card')
    const size = s.db.txns.size
    expect(candidates(s.db, 'receipt', f).map((t) => t.id)).toContain('card')
    const done = commitDocument(s.db, { id: 'd2', name: 'r' }, 'receipt', f, { txnId: 'card' })
    expect(done.status).toBe('matched')
    await s.apply(done.ops, 'doc')
    expect(s.db.txns.size).toBe(size)
    expect(commitDocument(s.db, { id: 'd3', name: 'r' }, 'receipt', f, {}).status).toBe('waiting')
  })
})

describe('redaction', () => {
  const text = 'SSN 123-45-6789, card 4111 1111 1111 1111, Account number: 000123456789, routing 021000021'
  it('removes identifiers', () => {
    const out = redactText(text, ['Maple Street'])
    for (const secret of ['123-45-6789', '4111 1111 1111 1111', '000123456789', '021000021']) expect(out).not.toContain(secret)
    expect(redactText('12 Maple Street', ['Maple Street'])).not.toContain('Maple')
    expect(findSensitive(text).length).toBeGreaterThanOrEqual(3)
  })
  it('boxes the words to black out on an image', () => {
    const word = (text: string, x0: number) => ({ text, box: { x0, y0: 0, x1: x0 + 50, y1: 10 } })
    const boxes = sensitiveBoxes([{ words: [word('SSN', 0), word('123-45-6789', 60)] }])
    expect(boxes.map((b) => b.x0)).toContain(60)
  })
})

describe('explorer and export', () => {
  it('excludes transfers and keeps totals consistent', async () => {
    const s = await demoStore()
    const all = facts(s.db, merchantKey)
    const spend = filter(all, { pick: { flow: ['Spending'] } })
    const p = pivot(spend, 'category', 'month', 'spending')
    expect(p.total).toBe(measure(spend, 'spending'))
    expect(p.body.reduce((n, r) => n + (r.total ?? 0), 0)).toBe(p.total)
    expect(all.some((f) => /transfer/i.test(f.category))).toBe(false)
  })
  it('round trips an encrypted export and refuses a wrong passphrase', async () => {
    const s = await demoStore()
    const sealed = await exportData(s.db, 'correct horse battery')
    expect(sealed).not.toContain('Groceries')
    await expect(readExport(sealed, 'wrong passphrase!')).rejects.toThrow(/passphrase/)
    expect(restoreOps(s.db, await readExport(sealed, 'correct horse battery'))).toHaveLength(0)
  })
  it('defuses spreadsheet formulas', () => {
    expect(toCsv([['=1+1', '@x', 5]])).not.toMatch(/^=|,@/)
  })
})

describe('pay calculator', () => {
  it('breaks a salary down and builds an hourly rate up', () => {
    const salary = annualGross({ payBasis: 'salary', annualSalary: 10_400_000 })!
    expect([perPeriod(salary, 'weekly'), perPeriod(salary, 'biweekly'), perPeriod(salary, 'monthly')]).toEqual([200_000, 400_000, 866_667])
    expect(annualGross({ payBasis: 'hourly', hourlyRate: 5000, hoursPerWeek: 40, paidWeeks: 52 })).toBe(10_400_000)
    expect(annualGross({ payBasis: 'paycheck', grossPerPay: 400_000, frequency: 'biweekly' })).toBe(10_400_000)
    expect(monthlyFrom(300_000, 'biweekly')).toBe(650_000)
  })
  it('leaves missing pay unknown, not zero', () => {
    expect(annualGross({ payBasis: 'salary', annualSalary: null })).toBeNull()
    expect(annualGross({ payBasis: 'hourly', hourlyRate: 5000, hoursPerWeek: null, paidWeeks: 52 })).toBeNull()
  })
})

describe('opening balance', () => {
  it('stores a debt as negative however it is typed', () => {
    expect([openingBalance('liability', 50_000), openingBalance('liability', -50_000)]).toEqual([-50_000, -50_000])
    expect([openingBalance('asset', 2_500), openingBalance('asset', 2_500, true), openingBalance('asset', -2_500)]).toEqual([2_500, -2_500, -2_500])
  })
})

describe('backup names', () => {
  it('reads old and new file names on a 12-hour clock', () => {
    expect(backupText('backup-2026-12-28_3-05-12pm_manual.json')).toMatch(/^Dec 28, 2026.*3:05\sPM, made by you$/)
    expect(backupText('backup-2026-12-28_12-07-00am_daily.json')).toMatch(/12:07\sAM, automatic$/)
    expect(backupText('backup-2026-12-28T23-05-12-345Z-manual.json')).toMatch(/(AM|PM), made by you$/)
    expect(backupText('something.json')).toBe('something.json')
  })
})
