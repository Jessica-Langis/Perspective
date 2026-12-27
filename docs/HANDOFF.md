# Handoff

1. **Overview:** web rebuild of the household finance app; records in your Google
   account; runs on phone and computer.
2–3. **Functionality and architecture:** ACCEPTANCE_CRITERIA.md, ARCHITECTURE.md.
4–5. **Reuse, themes and art:** REUSE_INVENTORY.md (six Front Porch themes).
6. **Calculation parity:** engine tests pass; no output comparison with the desktop app (FINANCIAL_CALCULATIONS.md).
7–8. **Documents:** DOCUMENT_PROCESSING.md.
9. **Sign-in and roles:** verified against simulated Google only.
10. **Google setup:** not started (needs you). GOOGLE_SETUP.md.
11–13. **Security, network, financial tests:** TEST_REPORT.md.
14. **Screenshots:** screenshots/.
15. **Backup and restore:** simulated backend and export round trip verified.
16. **Performance:** TEST_REPORT.md.

## 17. Your actions
1. Decide whether the repository is public, and confirm the artwork may be published.
2. Choose the Google account (shared with Family Hub, or separate).
3. Follow GOOGLE_SETUP.md, then run its checks with invented data.

## 18–19. Known issues and gaps
KNOWN_ISSUES.md and ACCEPTANCE_CRITERIA.md.

## 20. Deploy
DEPLOYMENT.md. Nothing has been committed, pushed or deployed.

## Also
Installed the Rust `wasm32-unknown-unknown` target on this computer. The existing
desktop application and Family Hub were not changed.
