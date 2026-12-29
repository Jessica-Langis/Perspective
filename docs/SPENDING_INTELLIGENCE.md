# Spending intelligence and adoptability (29 December 2026)

On branch `claude/wonderful-dirac-n20ozj`. **Not published:** publishing waits for
the owner's review.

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

## Usability targets, as observed

Checked by an automated browser run on sample data at 1366×850 and 375×812. No person
was timed.

| Target | Observed |
|---|---|
| Position understood in 30 s | Summary figures and picture are on the first screen. Not timed. |
| Drivers in 60 s | "Where our money goes" starts at the bottom edge on desktop and needs a scroll on a phone. Not timed. |
| Investigate a finding in one click | Yes, where the finding has entries behind it; others open the screen that fixes them. |
| Transactions within two clicks | Yes. |
| Return keeps context | Yes: investigation reopens, scroll position restored. |
| Weekly review under 5 minutes | Not timed. |
| Useful without a budget | Yes. |

## Owner review before publishing

1. In `web`, run `npm ci`, `npm run engine`, `npm run dev`, then open the address shown with `#demo`.
2. Read Home: does the picture match how you would describe the sample household?
3. Open a few findings, follow one to its entries, and come back.
4. Try it on a phone-width window, light and dark.
5. Decide whether the classification (which spending counts as essential or choice) suits you.
6. Only then merge to `main`, which publishes. Afterwards compare one month you know well.

## Screenshots (sample data)

`screenshots/desktop-home-light.jpg`, `desktop-home-dark.jpg`,
`desktop-investigation-light.jpg`, `phone-home-light.jpg`,
`phone-investigation-light.jpg`.
