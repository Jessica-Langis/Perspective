# Test report

## 29 December 2026, refinement (invented data, this container)

Published through pull request 12; the deploy workflow passed. The live screens were
not checked.

| Check | Result |
|---|---|
| `cargo test --release` | hfi-calc 106 passed, 1 ignored; hfi-ledger 16; facade 1 |
| `npm test` | 171 passed (21 files) |
| `npm run build`, `npm run check:public` | pass |
| Browser run, seven screen profiles | 425 checks passed (SPENDING_INTELLIGENCE.md lists what was not checked) |

## 29 December 2026, spending intelligence (invented data, this container)

| Check | Result |
|---|---|
| `cargo test --release` | hfi-calc 106 passed, 1 ignored; hfi-ledger 16; facade 1 |
| `npm test` | 162 passed (21 files), including 19 spending tests that cover the 20 scenarios |
| `tsc --noEmit`, `npm run build`, `npm run check:public` | pass |
| Browser run, 1366×850 and 375×812 | pass: drill-through, return, no sideways scroll, no console errors, no Home button under 24 px |
| Home analysis time | 32 ms at 1,000 entries, 52 ms at 5,000 (engine 42 and 88 ms) |

Not tested: real phone, screen reader, contrast, live Google, real bank files, timing
with a person.

## Earlier

| Check | Result |
|---|---|
| `cargo test --release` | hfi-calc 98 passed, 1 ignored; hfi-ledger 16 passed; facade 1 passed |
| `npm test` | 105 passed, including the December 2026 audit faults and phases 2 to 4 |
| `tsc --noEmit`, `npm run build` | pass |
| `npm run check:public` | pass (15 text files) |
| `npm audit` | 0 known vulnerabilities |

The backend and client tests run the real `Code.gs` on **simulated** Google
services: unauthorised and unlisted callers, forged, replayed, expired and
wrong-audience tokens, revocation, roles, rate limit, conflicts, repeat requests,
unknown tables, formula injection, interrupted write, file isolation, backup,
restore, tamper, repeat setup.

## Live deployment
28 December 2026:
- Each published change passed the deploy workflow; the latest is commit 33a83c7.
- The published code has the new tabs and templates and no sample data.
- In a temporary Edge profile the offline script installed, and with the network
  off the app opened and said records need a connection.

27 December 2026:
- Build and deploy workflow passed; the site loads.
- Script: status request answered, a nonce issued; `load` and `backup.restore`
  without a valid session refused; a malformed token refused.
- The Google sign-in button renders.
- The owner completed setup and reports "it works". Which individual checks were
  run was not recorded.

## Browser checks (sample data, development copy)
28 December 2026, phase 4: every tab at 375 px with no sideways scroll; folds
open; a scenario saved from a template; several transactions selected. The weekly
and monthly review steps and finishing them were exercised at 375 px.

Earlier: every destination opened at phone width (375 px) and desktop: no sideways page
scroll, no "NaN"/"undefined", no console errors after fixes. CSV import, a PDF
paystub and a photographed receipt were read and recorded in the dev build; photo
and PDF reading also in the production build with no security-policy violations
and no requests to other hosts. Screenshots: `screenshots/`, retaken on 28
December 2026 from sample data, except the receipt review, which is older.

Fixed during these checks: duplicate column name on the limits table, phone layout
of figures, tabs and transaction rows, month comparison wording, receipt category,
retirement running on the page thread, slow insights on long histories.

## Performance (this computer)
Recalculation: 0.09 s (350 entries), 0.2 s (5,000), 1.3 s (20,000).
Retirement about 3 s. Build 29 MB, mostly the bundled OCR, loaded only when used.

## Not tested
On the live app: unlisted account, roles, second device, Drive Inbox, backups,
and the screens added by the audit work while signed in. Also the installed app,
real phones, the review's five-minute target,
tablets, screen readers, keyboard-only walkthrough, scanned PDFs, DOCX and XLSX
in the browser, image redaction in the browser, restore through the screens.

## Data integrity and automation (30 December 2026)

- `npm test`: 218 passed (29 files). `cargo test --release` (engine): 123 passed, 1 ignored.
- `npm run build` and `npm run check:public` pass. Engine and backend unchanged.
- Browser, 360×780 and 1280×860, sample data with temporary made-up cases: no page
  errors or sideways scrolling; a category panel closed without moving the page.
- `tests/integrity.test.ts` holds one case per defect. Two earlier expectations
  changed on purpose: loan payments are two rows (principal, interest), and a payee
  sharing only its first word no longer inherits a category.
- Not tested: physical phone, live backend, timed review.
