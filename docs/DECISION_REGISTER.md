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

Superseded: the desktop application's SQLite/encrypted-file storage and
no-network rule apply only to the desktop application.
