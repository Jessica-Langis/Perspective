# Risks

| Risk | Level | Response |
|---|---|---|
| Real Google behaviour differs from the simulation | High | Run the GOOGLE_SETUP checks before real data |
| Script's Drive access in a shared account | Medium | Separate account, or accept |
| Web calculations differ from desktop | Medium | Compare a known month before relying |
| Extraction errors | Medium | Always review; reconcile closing balances |
| Redaction misses a number | Medium | Check the preview; redact by hand |
| Large history slows screens or hits Sheets limits | Low to medium | 20,000 entries: 1.3 s per recalculation locally |
| Free-tier limits change | Low | Exports keep the data portable |
