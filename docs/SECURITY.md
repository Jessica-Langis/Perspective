# Security

- Only `nonce` and `signIn` work without a session. Sign-in checks, on the server:
  Google's verification, issuer, audience, expiry, verified email, one-time nonce,
  no token replay, then the `USERS` list.
- Sessions: 256-bit random, stored hashed on the server, 30 days by default (`SESSION_DAYS`).
  The browser keeps the token in local storage until it expires or you sign out. The list and role are re-read
  on every request, so removal takes effect at once.
- Roles: viewer reads (including stored documents); editor also changes records,
  uploads and backs up; owner also previews and restores backups and sees status.
- No caller can name a Drive file, spreadsheet or folder; documents are addressed
  by registry id and checked to be inside this application's folders.
- Writes: script lock, revision check, request id, journal that finishes an
  interrupted write. Formula injection is neutralised.
- Browser: content security policy, no analytics, no third-party hosts except
  Google sign-in and Apps Script; React escaping; CSV export guards formulas.
- Offline: the service worker caches only same-origin app files, never requests to
  Google.
- Publication: `.gitignore` and `npm run check:public`.

**Mostly verified against simulated Google services** (see TEST_REPORT). On the
live script, calls without a session and a malformed token were refused. Refusal
of a real unlisted account and role limits have not been confirmed live.

Report a problem to the household owner; revoke access by editing `USERS`.
