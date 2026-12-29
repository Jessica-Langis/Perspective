import { describe, expect, it } from 'vitest'
import { friendlyDates } from '../src/data/format.ts'

describe('dates inside messages', () => {
  it('rewrites a date in a title', () => {
    expect(friendlyDates('Maple Hardware cabinet order on 2026-11-18', '2026-12-28')).toBe('Maple Hardware cabinet order on Wed, Nov 18')
  })
  it('rewrites several, and a month on its own', () => {
    expect(friendlyDates('Seen on 2027-01-04 and 2027-01-05. Clear by 2046-04.', '2027-01-10')).toBe('Seen on Mon, Jan 4 and Tue, Jan 5. Clear by Apr 2046.')
  })
  it('leaves other numbers alone', () => {
    for (const s of ['$2,026.11 a year', 'Rules 2027.1 for 2026-27', 'ref 12026-11-189']) expect(friendlyDates(s, '2026-12-28')).toBe(s)
  })
})
