# Data integrity and automation: report

Branch `claude/data-integrity`. Not merged, not published. Invented data only.

## 1. Confirmed defects and improvements

Each defect was reproduced by a failing test first (`web/tests/integrity.test.ts`).

| Confirmed defect | Correction |
|---|---|
| Unknown loan filed as Financial | Waits in Uncategorized until you say |
| Principal and interest merged | Two rows, tagged |
| Any "online transfer" excluded | Only when it names your own accounts or nobody |
| Deposit of equal amount merged into an expense | Both sides need transfer wording; hand-filed entries untouched |
| Card payment did not reduce the card | Matched to the card named |
| Built-in payee overrode corrections | Corrections win |
| Refunds and reimbursements counted as income | Filed against spending or as reimbursement |
| Venmo and similar learned a category | Never learned from |
| First word alone decided a category | Two words needed |
| Travel move changed untagged split parts, and could stop part way | Only tagged parts; resumable |
| Interrupted move could add targets twice | Targets saved in one commit |
| Old imports showed subscriptions as stopped | Judged against the account's latest entry |
| Bundled subscription added twice | Explained, counted once |

Improvements: transfer linking and confirmation, loan purpose question, one-step
Auto-sort undo, confirm/dismiss and renewal dates, detail inside categories, offsets
and sustained change, recurring creep, review steps, yearly cost funding.

## 2. Calculation corrections
See FINANCIAL_CALCULATIONS.md, "Four measures".

## 3. Reused
Tags, the investigation panel, Explore, the two reviews, planned costs and tax bills,
intentions, insight ranking, Undo.

## 4. Intelligence
"Recurring extras rose"; fell-here-rose-there now includes groceries with choices;
tracked habits say how long a reduction has held and whether it reached the total.

## 5. Migration safeguards
Idempotent, resumable, nothing erased; synthetic older-version records in
`merge.test.ts` and `integrity.test.ts`. The live Travel move already ran with the
earlier code (see KNOWN_ISSUES.md).

## 6. Less upkeep
Only uncertain items are asked about; answers are remembered; empty review steps are
skipped.

## 7. Tests
TEST_REPORT.md.

## 8. Limits
KNOWN_ISSUES.md.

## 9. Screenshots
`screenshots/integrity/` (sample data plus temporary made-up cases).

## 10. Owner review
1. Copy the data spreadsheet before publishing.
2. Money → Activity: answer the loan questions; read each pair before linking.
3. Press Auto-sort, then skim refunds and Entertainment and shopping.
4. Check split entries that had travel in them.
5. Subscriptions: confirm or dismiss what was detected.
6. Time one weekly review.

For a household already moved, the new migration code rewrites nothing; the
existing built-in payee pass still runs on load, now leaving your corrections. Figures can differ at once, because loans with no
evident purpose leave Financial until answered, and built-in payee rules now give way
to your corrections.
