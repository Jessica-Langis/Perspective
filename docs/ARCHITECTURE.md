# Architecture

```
Browser (static shell from GitHub Pages)
  React UI ── engine.wasm (Rust: ledger, budget, cash flow, debt, tax, retirement)
     │        PDF.js, Tesseract (bundled), XLSX/DOCX readers, redaction
     │  HTTPS POST {action, session, ...}
Google Apps Script web app (project account)
     ├─ script properties: CLIENT_ID, USERS, hashed sessions, folder and book ids
     ├─ Drive "Personal Wealth Studio/" (originals, backups)
     └─ two workbooks: Financial Data, Document Intelligence
```

## Data flow
1. Sign-in: backend issues a nonce; Google Identity Services returns an ID token;
   the backend verifies it and returns a 30-day session token.
2. `load` returns every table. All analysis happens in browser memory.
3. A change is validated by the engine, sent as `commit` with a request id and each
   record's last-seen revision, journaled, then written under a script lock.
4. Documents are read in the browser. Only extracted figures (and, if chosen, a
   redacted copy of the file) are sent to Google.

## Code map
- `web/src/data` model, store, Google client, sample household
- `web/src/logic` import, documents, rules, redaction, analytics, insights, backup,
  pay, entry, quick add, setup, balances, home figures, review, scenario templates,
  spending, findings, health, intentions
- `web/src/ui` shared pieces: forms and tables (`kit.tsx`), income calculator,
  quick add, update balances, checklist, "Can we afford…?"
- `web/src/pages` the six destinations, the review and Settings
- `engine/facade` JSON interface and the assembly ported from the desktop storage layer
- `engine/hfi-calc`, `engine/hfi-ledger` desktop calculation crates

## Choices and limits
- Records are loaded whole. Suited to household size; see TEST_REPORT for timings.
- The service worker caches only the shell. There is no offline access to records;
  offline the app says that records need a connection.
- Open pages re-read the records when they regain focus, unless a form is being edited.
- The retirement simulation runs in a web worker; other calculations run on the page.

Added 30 December 2026: `logic/transfers.ts` (pairing and confirmation),
`logic/detail.ts` (detail inside a category), `ui/checks.tsx` (questions only the
household can answer). Answers are kept in `settings`: `loan-purposes`,
`subscription-marks`. No backend or engine change.
