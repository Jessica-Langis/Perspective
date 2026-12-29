// "Needs you" wording and where each item leads (audit P1-3). Invented text only.
import { describe, expect, it } from 'vitest'
import { need } from '../src/logic/needs.ts'

const i = (id: string, title: string, txnIds?: string[]) => ({ id, title, txnIds, level: 'watch' as const, why: '', evidence: [], signature: '' })

describe('needs you', () => {
  it('shortens long messages and points at the fix', () => {
    const long = 'Tax is not fully forecast: Enter a regular paycheck for every job: without it, withholding is unknown.'
    expect(need(i(`data-${long}`, long))).toEqual({ title: 'Tax forecast is incomplete', button: 'Open taxes', to: 'plan?tab=Taxes' })
    expect(need(i('data-No bills are scheduled', 'No bills are scheduled')).to).toBe('money?tab=Income and bills')
    expect(need(i('odd-t1', 'Shop on 2026-11-19', ['t1']))).toEqual({ title: 'Unusual: Shop', button: 'See entry', to: 'money?ids=t1' })
    expect(need(i('uncategorised', '3 recent transactions have no category', ['a'])).title).toBe('3 entries need a category')
  })
})
