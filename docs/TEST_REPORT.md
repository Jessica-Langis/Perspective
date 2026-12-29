# Test report

| Check | Result |
|---|---|
| `cargo test --release` | hfi-calc 98 passed, 1 ignored; hfi-ledger 16 passed; facade 1 passed |
| `npm test` | 89 passed, including the December 2026 audit faults and phases 2 and 3 |
| `tsc --noEmit`, `npm run build` | pass |
| `npm run check:public` | pass (15 text files) |
| `npm audit` | 0 known vulnerabilities |

The backend and client tests run the real `Code.gs` on **simulated** Google
services: unauthorised and unlisted callers, forged, replayed, expired and
wrong-audience tokens, revocation, roles, rate limit, conflicts, repeat requests,
unknown tables, formula injection, interrupted write, file isolation, backup,
restore, tamper, repeat setup.

## Live deployment (27 December 2026)
- Build and deploy workflow passed; the site loads and the sample data opens.
- Script: status request answered, a nonce issued; `load` and `backup.restore`
  without a valid session refused; a malformed token refused.
- The Google sign-in button renders.
- The owner completed setup and reports "it works". Which individual checks were
  run was not recorded.

## Browser checks (sample data, development copy)
Every destination opened at phone width (375 px) and desktop: no sideways page
scroll, no "NaN"/"undefined", no console errors after fixes. CSV import, a PDF
paystub and a photographed receipt were read and recorded in the dev build; photo
and PDF reading also in the production build with no security-policy violations
and no requests to other hosts. Screenshots: `screenshots/` (some predate small
wording and layout fixes).

Fixed during these checks: duplicate column name on the limits table, phone layout
of figures, tabs and transaction rows, month comparison wording, receipt category,
retirement running on the page thread, slow insights on long histories.

## Performance (this computer)
Recalculation: 0.09 s (350 entries), 0.2 s (5,000), 1.3 s (20,000).
Retirement about 3 s. Build 29 MB, mostly the bundled OCR, loaded only when used.

## Not tested
On the live app: unlisted account, roles, second device, Drive Inbox, backups.
Also installed-app and offline behaviour, real phones,
tablets, screen readers, keyboard-only walkthrough, scanned PDFs, DOCX and XLSX
in the browser, image redaction in the browser, restore through the screens.
