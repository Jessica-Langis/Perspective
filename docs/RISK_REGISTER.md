# Risks

| Risk | Level | Response |
|---|---|---|
| Real Google behaviour differs from the simulation | Medium | Finish the live checks in HANDOFF.md |
| Script's Drive access in a shared account | Medium | Separate account, or accept |
| Web calculations differ from desktop | Medium | Compare a known month before relying |
| Extraction errors | Medium | Always review; reconcile closing balances |
| Redaction misses a number | Medium | Check the preview; redact by hand |
| Large history slows screens or hits Sheets limits | Low to medium | 20,000 entries: 1.3 s per recalculation locally |
| A signed-in device is lost | Medium | Remove the address from `USERS`, or wait for the 30-day expiry |
| Figures entered by hand drift from the bank | Medium | Update balances and the monthly review |
| Free-tier limits change | Low | Exports keep the data portable |
| A month judged complete is not, or the reverse | Medium | The reason is shown; check statements under Documents |
| Spending type differs from how the household sees it | Medium | Owner review; adjust category necessity, tags or projects |
| A wrong transfer link hides real money | Medium | Shown before linking; needs wording and a single partner; Undo |
| A listed subscription is wrongly taken as part of a bigger charge | Low | The screen says so; change "Billed through" |
