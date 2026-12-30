# Financial calculations

All amounts are integer cents. Engine: `engine/hfi-calc` and `engine/hfi-ledger`,
taken from the desktop application together with their tests. Methods, rounding,
sources and exclusions are written in the source of each module; the app shows the
tax rule version, the date it was checked, sources and what is not covered
(Plan → Taxes).

- **Tax rules cover 2027.** Until 1 January 2027 the screens already report 2027,
  so 2026 paychecks are not counted. Later years need a new rule pack.
- Baseline take-home: your entry, else paychecks of jobs not marked supplemental.
- Safe to spend: cash less obligations, reservations, floor and everyday spending
  until the next pay.
- Retirement: deterministic runs, stress cases and 1,000 seeded simulations.
  Estimates, not advice.

## Everyday spending and bills

Changed 29 December 2026. Before this, a bill's whole category was left out of
everyday spending, so other spending in it vanished, and a bill filed differently
from its history counted twice.

- A category target is the category's **total, bills included**. Scheduled bills and
  payments, and a twelfth of yearly costs, are taken off it; it never goes below zero.
- From history, only the entries that paid a bill, a debt's required payment or a
  planned cost are left out: matched by amount and date (the bill's matching window),
  including dates before the bill was entered. In the bill's own category a change of
  up to 20% still matches; an entry filed in another category must match exactly.
- A bill with no category takes the category of its latest matched payment. With
  neither, a note asks for one.
- Not covered: a payment above the required amount with no schedule; a changed amount
  on an entry with no category; an unrelated purchase of exactly the same amount
  within the window can be taken for a bill that was not paid. Budget's paycheck table
  still leaves out bills that have no target.

Tests: `cashflow_tests.rs`, from `a_bill_takes_its_own_payments_out_not_its_category`.

## Card and loan payments

Changed 29 December 2026. Before this, an imported loan payment was uncategorised
spending and the loan never fell.

- A bank entry is read as a debt payment when exactly one debt fits: the same payee
  paid it before, or the wording says payment and the amount is the one scheduled, the
  minimum (near the due day) or the statement balance. A rule the owner made wins, and
  the import preview can say it is not a debt payment.
- Loan: interest is **estimated** as balance × annual rate ÷ 12, then escrow from the
  debt's terms; the rest reduces the loan. The whole payment counts as spending, under
  what the loan is for.
  Card: the whole payment reduces the card.
- A payment dated on or before the entered balance moves that balance back, so it is
  not taken off twice.
- An unrecognised entry can be named "Payment to …" in the weekly or monthly review;
  later imports recognise the payee. Entries already filed under a spending category
  are not converted.

Tests: `web/tests/debtpay.test.ts`.

## Pay already received

Changed 29 December 2026. Before this, pay deposited early was forecast again, and on
payday today's pay was in neither the balance nor the forecast.

- A job's pay is not expected again when an income entry in checking or cash, dated up
  to 4 days before the pay date, is within 10% of take-home (25% where take-home is
  estimated). Each deposit counts once; transfers never count.
- Today's pay is expected until such an entry exists. Safe to spend still runs to the
  following pay day.
- Not covered: pay split between accounts or more than that tolerance from take-home;
  a balance updated by hand on payday without a deposit entry counts it twice that day.

Tests: `cashflow_tests.rs`, from `pay_that_arrived_early_is_not_expected_again`.

## Extra-job pay received

Changed 29 December 2026. Money and the briefing use one figure: income entries marked
supplemental or naming an extra job's employer, plus extra-job or bonus paystubs with no
matching deposit (10%, 5 days). A deposit with neither the mark nor the name, and no
paystub, is not recognised.

## Set-aside for planned costs

Changed 29 December 2026. Before this, money already in a goal for a one-off cost was
saved for again.

- Budget's monthly set-aside is a twelfth of each yearly cost, plus for each one-off
  cost what goals linked to it do not yet hold, over the months left (rounded up). The
  one-off part equals that goal's monthly need when the dates agree.
- "Yearly costs, a month's share" in the waterfall is the yearly part only; one-off
  costs are funded from what is free to direct.
- Yearly costs stay at a twelfth whatever is saved. A goal not linked to a planned cost
  is not netted off.

## Goal dates in comparisons

Added 29 December 2026. "Can we afford?" shows the month from which each unfinished goal
stays funded, with and without the change. A goal drawn on to cover a shortfall counts
again only once it is made up. Other goal dates are unchanged: they are the first month
the target is met. The goal form shows what is left over the months to its date,
rounded up.

## Usual spending with little history

Changed 29 December 2026. Spending on record was scaled to 30 days from however few days
it covered, so one purchase three days old read as ten of them a month. With under 30
days on record the total is now counted as one month, which can understate it; budget
targets still apply when higher. The forecast says the figure is rough.

## Parity with the desktop application
The calculation crates pass their own tests. The step that gathers records into
their inputs was rewritten for the web and has **not** been compared
output-for-output with the desktop app. Known differences: the current month's
baseline is not stored automatically; "still wanted" answers on recurring charges
are not applied; the desktop optimiser, investment CSV and OFX import, shared-copy
encryption and reconciliation screen are not offered.

## Take-home before a paystub

A job with no regular paycheck uses the owner's take-home figure if typed, else
an estimate: gross less 2027 federal income tax (household wages, standard
deduction, no credits or other income; Single if filing status is unset), Social
Security, Medicare, Washington premiums (no tax for other states) and the
contributions on the job. Health premiums and other deductions are not known.
Estimates are labelled, are never stored as paychecks and do not enter the tax
forecast. A paystub replaces them.

## One month of regular pay

Every screen uses the same two figures (changed December 2026; before this,
five screens gave five different "left over" amounts, and Budget left out any
bill that had no category target).

```
Left from regular pay = baseline take-home − required debt payments − bills
                        − everyday spending − a month's share of yearly costs
                        − tax to set aside
Free to direct        = left from regular pay (or your own spare amount)
                        + extra-job pay kept for debt and savings
                        − planned investing
```

Both are unknown until take-home and usual spending are known. Left may be
negative. The debt plan itself is unchanged: it still sends the spare amount
before investing to debts and savings, so its dates can be slightly earlier than
the scenario path when monthly investing is set.

## Pay entered twice

A scheduled "Income" item is left out of the forecast, and reported on Bills, when
it is a job's pay: its dates fall within three days of the pay dates at the same
rhythm and its amount is within 10% of take-home, or its name contains the
employer and the amount is within 25%. "It is separate income" counts it again.
Without this the forecast counted the pay twice.

## Minimum payments only

If paying only the required amounts never clears the debts within 50 years, no
"interest saved" figure is given. It used to report the difference from a total
that had grown without limit.

## Imports and typed entries

An imported line matches a hand-typed entry on the same account with the same
amount within four days. The typed entry is kept and takes the bank's
fingerprint; reversing the import restores it. "It is a second one" adds the
line as new.

## Blank and zero

A blank number is refused unless the field means "none" when blank. Gross pay
and federal withholding are required on a paycheck. A statement with no interest
rate no longer creates debt terms at 0%. Zeros recorded earlier cannot be told
from blanks, so 0% rates and $0 targets are listed under "What needs attention".

## Provisional tax

Until every job has a paystub in the tax year there is no balance. The engine's
provisional estimate is now shown, labelled, with the amount if the unrecorded
jobs withhold nothing.

## Dated pay changes

A change applies to pay dates on or after its date: expected paychecks, the cash
forecast, the budget (once in force today) and the yearly projections. Take-home
after a change is what you typed for it, otherwise an estimate; a paystub dated
before the change no longer describes later pay, and a paystub dated after it
takes over. Contribution percentages follow the job's current ones. The estimate
is worked out with today's tax rules.

## "Can we afford…?" and scenario templates

Each makes one ordinary scenario change (one-off, loan purchase, monthly cost or
job ending) and runs the same engine. The preview compares 12 months. The engine's
"free to direct" figure subtracts a new loan's payment while the loan runs
(corrected 29 December 2026). Extra payments
in the debt plan apply to the new loan too, so it can clear early.

## Statement checks

A statement balance for a bank, card or loan account is compared with the sum of
its transactions on that date; a difference of $1.00 or less counts as agreement.
It does not replace the records. A difference stays under "What needs attention"
until the records agree. An adjustment is a transaction against Opening balances,
so it is never counted as spending or income. Property and investment values are
stored as dated values, as before.

## Spending intelligence (29 December 2026)

- **Consumption spending:** spending entries less reimbursements. Transfers, card
  payments and savings are not spending. Loan payments are, principal included.
- **Retained income:** income less spending. It includes money then used for savings.
- **Ordinary spending:** consumption less planned irregular and unexpected.
- **Regular (primary) income:** only deposits identified as such: set on the entry,
  a job's name in the description, or an earlier answer for the same payer. Others
  are counted in income as not yet identified.
- **Coverage, three measures:** ordinary (actual regular income against ordinary
  spending, loan payments included, up to three complete months); every obligation
  (the engine's planned "left from regular pay", with planned costs and tax funding);
  goals too (that, less goals' monthly amounts and planned investing). A tax reserve
  shortfall is stated beside them.
- **Reimbursements:** not assigned to categories. Breakdowns are gross and show the
  reimbursements as one separate line down to net spending.
- **Retained income:** also equals the change across the household's own accounts
  (checking and cash, savings, retirement, investments, loans, cards), shown when opened.
- **Type of spending,** first match wins: no category → unclassified; tag
  `unexpected` or `emergency` → unexpected; in a project, tagged `planned`, or
  matching a planned cost (within 25% and 45 days) → planned irregular; a scheduled
  bill → essential if variable, recurring if a choice, otherwise fixed; a loan
  payment → fixed; a repeating Home payment → fixed; subscriptions → recurring; otherwise by the
  category's necessity.
- **Complete month:** over; records start by the 7th; no watched checking or card
  account is missing for the month, or stops before the 20th when it usually runs
  later, and no statement check disagrees within it. This is a guess and can be wrong
  for quiet accounts. It is **verified** only when every watched account also has a
  statement closing from the 25th on, or an agreeing balance check after month end.
- **Comparisons:** a month against the average of up to three complete months before
  it; the current month against the same days of the last complete one; 3 or 6 months
  against the complete months in the window before, at their monthly rate; year to
  date and custom ranges only when records fully cover the earlier dates.
- **Worth mentioning:** a change of at least $50 and 10% in habitual spending.
- **Ranking:** by kind of finding, then size (monthly and one-off amounts are not
  converted into each other), area, urgency and persistence, less low confidence.
- **Price rise:** also recognised when the new price has repeated, for up to three charges.
- **Interest ahead** is Unknown when a debt lacks terms or is never paid off.

## Four measures (30 December 2026)

| Measure | Meaning | Where it comes from |
|---|---|---|
| Household outflows | Money leaving, required loan payments included | Spending less reimbursements, loan payments in full |
| Consumption spending | Purchases, services, interest, fees | The above less loan principal (`principal`) |
| Financial progress | Saved, invested, principal paid | `saved` and `principal`; wealth change is under Wealth |
| Internal transfers | Between own accounts | Excluded from income and spending |

The "spending" shown on screen is household outflows, as the owner prefers. Retained
income is income less that figure, so principal is not counted again as saving.

- Loan rows are split into principal and interest; with no rate the row says the
  interest is unknown. Missing terms are never treated as a zero rate.
- A refund is negative spending in its category. A reimbursement reduces spending and
  is not income. Unidentified deposits count as income but never as regular pay.
- A transfer is linked only for opposite amounts, different accounts, within four
  days, with wording or an existing Transfer mark, and only one possible partner.
- A subscription is "stopped" only against the latest entry on its account. A listed
  one matching by name and price, or billed through a charge at least as large with
  the same frequency, is not added again.
- Yearly costs: monthly figure = amount not set aside ÷ months to the due date.
