# Known issues

From the integrity work, 30 December 2026:

- Travel was already restored on the live app by the earlier code, which moved every
  Shopping part of an entry tagged travel. Check split entries there.
- Category rules, targets and bills that travel was folded into were not moved back.
- Transfers with no transfer wording on either side are never paired.
- An unrecognised refund still counts as income; change its category to fix it.
- A reimbursement is still not matched to the purchase it repays.
- Loan interest remains an estimate from the rate.
- Subscriptions can be confirmed or dismissed, but a detected price cannot be edited.
- The weekly review has not been timed. Not tried on a physical phone or live Google.

Found 29 December 2026, not yet fixed (details in AUDIT_2026-12-29):

- A payment above a debt's required amount, with no schedule, is also counted as
  everyday spending. So is a bill whose amount changed and whose entry has no category.
- Budget's paycheck-by-paycheck table leaves out bills that have no category target.
- Loan payments filed under a spending category before 29 December 2026 are not
  converted; loan interest on imports is an estimate, so compare with statements.
- Pay split between accounts, or far from the usual amount, is not recognised when it
  arrives early and is forecast again.
- A goal is netted off a planned cost only when linked to it on the goal itself.

From the spending intelligence work:

- Reimbursements are not matched to the purchase they repay, so category figures and
  trends are before them. Money's Budget and Explore totals are also before them.
- Coverage of ordinary spending is from actual deposits; "every obligation" is from
  the plan, so the two are not the same basis.
- With less than a year of records, year to date has nothing to compare with.
- The chosen period is not kept after the app is reloaded.
- In landscape the header scrolls away, so "+ Add" means scrolling up.
- Whether a month is complete is judged from account activity and can be wrong.
- "Unexpected" spending is recognised only by a tag.
- A year-over-year change shows only for slow recurring growth (needs 15 months).
- Not checked: real phone, screen reader, contrast measurement, live Google, timed use.

Earlier:

- Refusal of an unlisted account, roles, a second device, the Drive Inbox check
  and backup/restore are not confirmed on the live app.
- Offline support does not register in the Claude desktop app's built-in browser; on the
  live site it registers and caches in Edge (checked 28 December 2026). Offline, the app
  opens but shows no records, by design, and says that records need a connection.
- Before 1 January 2027 the tax screens already report 2027, so 2026 paychecks
  are not counted.
- Retirement projection takes about 3 seconds and re-runs after changes.
- Each change recalculates everything (about 0.2 s at 5,000 entries, 1.3 s at 20,000 on this computer; slower on phones).
- Extracted text is not kept: reviewing a document again needs the file (from Drive or re-added).
- The file picker offers .xls, .doc and .heic, which are then reported unsupported.
- Old backups are not pruned.
- Sign-in attempt limits are shared by everyone, so junk requests can delay sign-in.
- Debt plan dates ignore planned monthly investing (see FINANCIAL_CALCULATIONS).
- Typing an entry after its bank line was imported still records it twice.
- Records duplicated by an earlier date correction are not removed automatically.
- The bill-matching window and tax reserve account cannot be set in the app.
- Money → Activity is not grouped by day; the transaction list, net worth and
  income and bills are longer than three phone screens.
- Goals, irregular costs and projects are three separate lists.
- See AUDIT_2026-12 for the remaining usability findings and ACCEPTANCE_CRITERIA
  for missing requirements.
