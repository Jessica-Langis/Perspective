# Reuse inventory

| Source | Capability | Outcome | Notes | Tests |
|---|---|---|---|---|
| Desktop (Financial_Manager) `hfi-calc`, `hfi-ledger` | Calculations, CSV parsing, insights | **Reused**, small changes (serde derives, no threads on wasm, two faster scans) | AGPL-3.0 | 115 Rust tests pass, 1 ignored |
| Desktop `hfi-storage` | How records are assembled into results | **Adapted** into `facade/assemble.rs` | Ported by reading; not compared output-for-output with the desktop app | engine.test.ts |
| Desktop `hfi-crypto`, SQLite storage, backups | Local storage and encryption | **Replaced** by Google storage and a new encrypted export | Desktop backups cannot be imported | logic.test.ts |
| Family Hub | Google sign-in + Apps Script session pattern; Pages workflow with a privacy check | **Pattern reused**, code rewritten | No ids, lists or config copied; Family Hub not modified | backend tests |
| Front Porch | Six themes and painted art | **Reused** art and colour tokens | Confirm you own or may publish the art before making the repository public | screenshots |
| Prosper | Bundled OCR approach | **Pattern reused** (Tesseract copied into the build) | Apache-2.0 | browser check |
| Wayfinder | Backup approach | **Not reused**; only briefly looked at | | |
| Career Finder | | **Not reviewed** | | |

Third-party packages: react, react-dom, fflate (MIT); pdfjs-dist, tesseract.js
(Apache-2.0); @tesseract.js-data/eng (MIT). `npm audit`: 0 known vulnerabilities.
