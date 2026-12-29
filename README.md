# Perspective (Personal Wealth Studio 2.0)

A private household finance application that runs in the browser and keeps its
records in the owner's own Google Drive and Sheets. It connects to no bank,
moves no money and sends nothing to any other service. This repository holds the
application only; it must never contain household data.

**State:** live at <https://jessica-langis.github.io/Perspective/> and connected to the
owner's Google account since 27 December 2026. The owner reports it works; see
[docs/TEST_REPORT.md](docs/TEST_REPORT.md) for what has and has not been checked.
As of 28 December 2026 phases 1 to 4 of [the audit](docs/AUDIT_2026-12.md) are
published, except merging savings goals, irregular costs and projects.

## What it does

- **Home:** available money, regular-pay coverage, net worth and what to do next.
- **Money, Plan, Wealth:** transactions, budget, pay and bills, goals and debt,
  taxes, "what if" questions, net worth and retirement.
- **Entry:** quick add, an income calculator, balance updates, statement and
  paystub import with review, and a weekly and monthly review.
- **Privacy:** Google sign-in limited to a household list. Offline, the app opens
  but shows no records.

## Try it

```powershell
cd web
npm install
npm run engine   # needs Rust with the wasm32-unknown-unknown target
npm run dev      # sample data is offered here only, never on the published site
```

`npm test`, `npm run build`, `npm run check:public`; engine tests with
`cargo test --release` in `engine/`.

| Folder | Contents |
|---|---|
| `web/` | React + TypeScript application |
| `engine/` | Rust calculation engine (from the desktop application), compiled to WebAssembly |
| `backend/` | Google Apps Script, the only route to the data |
| `docs/` | Documentation; start with `HANDOFF.md`, `USER_GUIDE.md`, `GOOGLE_SETUP.md`, `KNOWN_ISSUES.md` |

Licence: AGPL-3.0-only (see `LICENSE`).
