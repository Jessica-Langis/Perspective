# Financial calculations

All amounts are integer cents. Engine: `engine/hfi-calc` and `engine/hfi-ledger`,
taken from the desktop application together with their tests. Methods, rounding,
sources and exclusions are written in the source of each module; the app shows the
tax rule version, the date it was checked, sources and what is not covered
(Plan → Pay and taxes).

- **Tax rules cover 2027.** Until 1 January 2027 the screens already report 2027,
  so 2026 paychecks are not counted. Later years need a new rule pack.
- Baseline take-home: your entry, else paychecks of jobs not marked supplemental.
- Safe to spend: cash less obligations, reservations, floor and everyday spending
  until the next pay.
- Retirement: deterministic runs, stress cases and 1,000 seeded simulations.
  Estimates, not advice.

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
