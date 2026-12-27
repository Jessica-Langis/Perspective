# Perspective (Personal Wealth Studio 2.0)

A private household finance application that runs in the browser and keeps its
records in the owner's own Google Drive and Sheets. It connects to no bank,
moves no money and sends nothing to any other service. This repository holds the
application only; it must never contain household data.

**State:** built and tested locally with invented data. It has **not** been
deployed to GitHub Pages or connected to a real Google account yet. See
[docs/HANDOFF.md](docs/HANDOFF.md).

## Try it

```powershell
cd web
npm install
npm run engine   # needs Rust with the wasm32-unknown-unknown target
npm run dev      # then "Explore with invented sample data"
```

`npm test`, `npm run build`, `npm run check:public`; engine tests with
`cargo test --release` in `engine/`.

| Folder | Contents |
|---|---|
| `web/` | React + TypeScript application |
| `engine/` | Rust calculation engine (from the desktop application), compiled to WebAssembly |
| `backend/` | Google Apps Script, the only route to the data |
| `docs/` | Documentation; start with `HANDOFF.md`, `USER_GUIDE.md`, `GOOGLE_SETUP.md` |

Licence: AGPL-3.0-only (see `LICENSE`).
