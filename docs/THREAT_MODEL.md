# Threat model

| Threat | Control | What remains |
|---|---|---|
| Stranger calls the web app | Session required; allowlist | The URL is public; repeated junk calls can hit the shared sign-in limit and quota |
| Stolen session token | 30-day expiry, sign out, removal from list | Valid until then on that device |
| Script injection in the app | CSP, escaping, few dependencies | A compromised dependency or repository could read data while signed in |
| Compromised GitHub account | Two-step verification (owner) | Could publish a malicious app |
| Project Google account compromised | Two-step verification (owner) | All data exposed |
| **Script's broad Drive permission** | Code touches only its own folders | The account that also hosts Family Hub grants this script access to all its Drive. A separate account would remove that |
| Sensitive numbers stored | Text redaction, redacted uploads | Pattern matching can miss; Drive-dropped files are not redacted |
| Lost device | Nothing stored on it but the theme; session ends with the tab | Downloaded exports are the owner's to protect |
| Someone changes data wrongly | Undo, revisions, daily backups | Editors are trusted; no per-change audit trail |
