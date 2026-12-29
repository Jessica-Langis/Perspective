# Spending intelligence and adoptability (29 December 2026)

First version published through pull request 11. The refinement below is on branch
`claude/wonderful-dirac-n20ozj` and **not published:** it waits for the owner's review.

## Inventory before the work

| Capability | State found | Now |
|---|---|---|
| Ledger, budget, cash flow, debt, tax, retirement engine | Implemented and usable | Reused |
| Explorer: cross-filter, pivot, saved views, export | Implemented and usable | Opens already filtered from a finding |
| Health dimensions (engine `guidance`) | Implemented, shown nowhere | Seven dimensions on Home |
| Insights with evidence, snooze, dismiss | Implemented, poorly surfaced | One ranked layer with drill-through |
| Briefing, goals, targets, reviews | Implemented, poorly surfaced | Linked from Home |
| Spending by type, comparisons with drivers | Partial | Built |
| Incomplete-month handling | Partial | Built (heuristic) |
| Intentions and measuring the effect | Missing and necessary | Built |
| Interest ahead with missing debt terms; What if free figure with a new loan | Needed correctness | Fixed |
| Bank links, outside AI or services, health score | Out of scope | Not built |

## How it fits together

`logic/spending.ts` (classification, month totals, comparisons) feeds
`logic/findings.ts` and `logic/health.ts`; `logic/insights.ts` merges those with the
earlier insights and ranks them. Everything runs in the browser on records already
loaded. The only new stored record is the settings entry `intentions`.

## Refinement: layout, phone scrolling and consistency

| Measured on sample data | Before | After |
|---|---|---|
| Spending section starts, phone 390×844 | 1,113 px | 339 px (first bar at 462 px or less) |
| Spending section starts, desktop 1366×850 | 815 px | 274 px |
| Home page length, phone | 5,836 px | 3,758 px |

- One period selector (month to date, last month, 3 or 6 months, year to date, custom)
  drives the figures, breakdown, findings and investigations. Cash, health and
  "needs attention" are as of today and say so; the trend chart is the last 12 months.
- An investigation opened from a finding keeps its months, filter and exclusions.
- "+ Add" moved into the header so nothing floats over figures. The phone header
  stays in view, except on a short (landscape) screen.

### What was checked, and what was not

An automated browser run covered 360×800, 375×812, 390×844, 412×915, a Pixel 7
profile, 844×390 landscape and 1366×850: 425 checks, all passing. The keyboard was
imitated by shrinking the window. **Not done:** a physical phone, real Android Chrome,
installed (standalone) mode, a screen reader, contrast measurement, or timing a person.

## Owner review before publishing

1. In `web`, run `npm ci && npm run engine && npm run dev -- --host`, open the address
   with `#demo`, and open the same address on a phone on the same network.
2. Change the period and see that figures, breakdown and findings move together.
3. Open a finding, scroll to the end, close it; edit an entry and come back.
4. Open **Income** and **Retained income** and check the explanations make sense.
5. Once published, expect deposits whose wording names no employer to show as not yet
   identified. Answer once per payer in the Income panel.

## Screenshots (sample data)

`screenshots/refinement/before/` and `after/`.
