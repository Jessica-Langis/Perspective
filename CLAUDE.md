# Working rules for this project

- Scope and authority: `docs/MASTER_PRODUCT_SPEC.md`. It replaces the desktop-only,
  offline-only rules of the earlier desktop application for this web app only.
- Use invented data only. Never ask for or read real financial records.
- The repository may be public: no addresses, ids, secrets, exports or statements.
- Only GitHub and Google infrastructure; no other runtime services or CDNs
  (Google Identity Services sign-in script is the single external script).
- Never modify Family Hub, the desktop application or other household projects.
- Money is integer cents; rates are basis points; unknown is never zero.
- The backend accepts no Drive or spreadsheet ids from callers and never deletes originals.
- Before handing over: `cargo test --release`, `npm test`, `npm run build`, `npm run check:public`.
- Do not claim anything works that has not been run and checked.
