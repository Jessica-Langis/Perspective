# Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | The web app supersedes desktop-only and offline-only rules | Owner assignment |
| D2 | New project folder; desktop app untouched | Assignment |
| D3 | Reuse the Rust engine as WebAssembly, not a TypeScript rewrite | Keeps tested calculations |
| D4 | No wasm-bindgen; a three-function JSON ABI | Fewer dependencies and tools |
| D5 | Sequential retirement comparisons on wasm | No threads in the browser build |
| D6 | Own XLSX/DOCX readers (fflate), own SVG charts and pivot; no SheetJS, Mammoth, ECharts, Papa | Smaller, auditable |
| D7 | ID token + server nonce, then own session tokens | Server-side allowlist, immediate revocation |
| D8 | Keep originals; files are only moved, never deleted | Assignment |
| D9 | Upload from the app redacts by default and needs approval of the copy | Fail safe |
| D10 | AGPL-3.0-only | The reused engine is AGPL |
| D11 | Removed two redundant history scans in spending insights (same results) | 7 s to 1.3 s at 20,000 transactions |
| D12 | Sign-in lasts 30 days on a device (`SESSION_DAYS`, 90 at most) | Owner request |
| D13 | Sample data only in local development | Owner request: no one mistakes invented figures for theirs |
| D14 | Two monthly figures everywhere: Left from regular pay, Free to direct | Five screens gave five answers |
| D15 | Money and Plan have four tabs; Documents two | Audit P2-2 |
| D16 | **Open:** merge savings goals, irregular costs and projects? | Changes stored records; owner has not decided |
| D17 | Spending intelligence is TypeScript over the recorded entries; the engine stays the source of forecasts | No new storage or service |
| D18 | Intentions are one settings entry and reuse category targets | No second budgeting system |
| D19 | Health is seven separate states with their own confidence, no score | Assignment |
| D20 | Home opens on the last calendar month, qualified if incomplete (month to date if it has no records) | Never swap in an older month silently |
| D21 | Unidentified deposits are never regular pay; one answer covers a payer | Overstating it would mislead |
| D24 | Whole loan payments count as spending; balances still fall | Owner wants the true cost of vehicles and loans |
| D23 | Subscriptions is a fifth Money tab; it calculates and shows, and stores nothing | Owner request; keeps six destinations |
| D22 | "+ Add" sits in the header, not floating | It covered figures and controls |
| D25 | A loan with no known purpose is asked about, not filed as Financial | A guess misstated spending and consumer debt |
| D26 | "Online transfer" naming nobody outside stays a transfer | The owner asked for it; a named person is not assumed to be internal |
| D27 | Pairs already imported are linked only when pressed | Leaving money out of totals should be seen first |
| D28 | A payee must share two words to inherit a category | One word matched unrelated businesses |

Superseded: the desktop application's SQLite/encrypted-file storage and
no-network rule apply only to the desktop application.
