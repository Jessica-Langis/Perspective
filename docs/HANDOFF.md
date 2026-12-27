# Handoff

1. **Overview:** web rebuild of the household finance app; records in your Google
   account; runs on phone and computer.
2–3. **Functionality and architecture:** ACCEPTANCE_CRITERIA.md, ARCHITECTURE.md.
4–5. **Reuse, themes and art:** REUSE_INVENTORY.md (six Front Porch themes).
6. **Calculation parity:** engine tests pass; no output comparison with the desktop app (FINANCIAL_CALCULATIONS.md).
7–8. **Documents:** DOCUMENT_PROCESSING.md.
9. **Sign-in and roles:** tested on simulated Google; live checks in TEST_REPORT.md.
10. **Google setup:** done; the owner reports the live app works. GOOGLE_SETUP.md.
11–13. **Security, network, financial tests:** TEST_REPORT.md.
14. **Screenshots:** screenshots/.
15. **Backup and restore:** simulated backend and export round trip verified.
16. **Performance:** TEST_REPORT.md.

## 17. Your actions
1. With a Google account that is not in `USERS`, confirm sign-in is refused.
2. Make one backup and preview its restore before relying on backups.
3. Compare a month you know well with the desktop application.

## 18–19. Known issues and gaps
KNOWN_ISSUES.md and ACCEPTANCE_CRITERIA.md.

## 20. Deploy
DEPLOYMENT.md. Deployed on 27 December 2026.

## Also
Installed the Rust `wasm32-unknown-unknown` target on this computer. The existing
desktop application and Family Hub were not changed.
