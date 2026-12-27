# Security

- Only `nonce` and `signIn` work without a session. Sign-in checks, on the server:
  Google's verification, issuer, audience, expiry, verified email, one-time nonce,
  no token replay, then the `USERS` list.
- Sessions: 256-bit random, stored hashed, 12 hours. The list and role are re-read
  on every request, so removal takes effect at once.
- Roles: viewer reads (including stored documents); editor also changes records,
  uploads and backs up; owner also previews and restores backups and sees status.
- No caller can name a Drive file, spreadsheet or folder; documents are addressed
  by registry id and checked to be inside this application's folders.
- Writes: script lock, revision check, request id, journal that finishes an
  interrupted write. Formula injection is neutralised.
- Browser: content security policy, no analytics, no third-party hosts except
  Google sign-in and Apps Script; React escaping; CSV export guards formulas.
- Publication: `.gitignore` and `npm run check:public`.

**Verified only against simulated Google services** (see TEST_REPORT). Real sign-in,
real Apps Script behaviour and the deployed policy still need checking.

Report a problem to the household owner; revoke access by editing `USERS`.
