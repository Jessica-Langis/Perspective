# Acceptance criteria and requirements register

V = implemented and verified locally with invented data · A = implemented, awaiting
real Google/GitHub authorisation · P = partial · N = not implemented

| Area | State | Note |
|---|---|---|
| Separate web app; public build holds no private data | V | |
| GitHub Pages deployment | A | workflow not yet run |
| Drive folder, workbooks, script, setup | A | tested with fake services |
| Google sign-in, allowlist, roles | A | tested with fake services |
| CSV/XLSX import, mapping, duplicates, reversal | V | CSV in browser; XLSX reader not tried with a real Excel file |
| PDF text, photo OCR, paystub, receipt | V | simple invented files only |
| Scanned PDF, DOCX | P | built, not tried |
| Redaction | P | text tests; image blackout not seen in browser |
| Learning rules, history preview, hand edits protected | V | exceptions have no screen |
| Matching receipt/paystub/bill to bank entry | P | no one-to-many or manual unlink |
| Accounts, categories, splits, tags, transfers | V / P | no subcategories, no per-account balance history |
| Budgets, bills, forecast, income classes | V | |
| Payroll, tax, limits | V | 2027 rules |
| Savings, debt strategies, allocation compare | V | allocation shows debt vs savings only |
| Scenarios, independence | V | |
| Net worth, retirement | V | |
| Explorer: slicers, cross-filter, drill, pivot, saved views, export | V | |
| Measures: debt reduction, spending growth, frequency, net worth change, forecast comparison | N/P | |
| Insights with evidence, snooze/dismiss, briefing | V | no "resolved" state |
| Receipt product prices | P | by exact name; no unit prices, utility, insurance or warranty tracking |
| Data quality | P | insights and coverage; no dedicated screen |
| Themes, light/dark, phone and desktop | V | real phone, tablet and screen reader not tried |
| Automation | A / P | scan and backup only; other checks happen on opening the app |
| Backup, restore, export | V export · A Drive | |
| Household administration in the app | N | edit Script properties |
| Migration of desktop data | N | re-import statements |
