# Handoff

State on 30 December 2026. Integrity and automation work is on branch
`claude/data-integrity`, not published (INTEGRITY_AUTOMATION.md). Earlier state, 28 December: Spending intelligence and its refinement (29 December)
are published; check them on the live app (SPENDING_INTELLIGENCE.md).

1. **Overview:** web rebuild of the household finance app; records in your Google
   account; runs on phone and computer. Live and published from `main`.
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
4. Sign in on your phone, and have the second person make a change.
5. Time one weekly review (target: five minutes with 30 new transactions).
6. Check that the script's deployed version includes `SESSION_DAYS`; if it does
   not, paste `backend/Code.gs` and publish a new version (GOOGLE_SETUP.md).
   Without it, sign-ins end sooner than 30 days.
7. Decide whether goals, irregular costs and projects become one list.

## 18–19. Known issues and gaps
KNOWN_ISSUES.md and ACCEPTANCE_CRITERIA.md.

## 20. Deploy
DEPLOYMENT.md. First deployed on 27 December 2026.

## Also
Installed the Rust `wasm32-unknown-unknown` target on this computer. The existing
desktop application and Family Hub were not changed.
