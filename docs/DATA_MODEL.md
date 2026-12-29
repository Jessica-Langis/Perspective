# Data model

Every record: `id`, `_rev`, plus fields. Sheet columns: `id | rev | date | label | json`
(one tab per collection). Cells that could be read as formulas are neutralised.

**Financial Data workbook:** accounts (balance accounts and categories), txns,
people, jobs, paychecks, taxItems, targets, planned, baselines, schedules, done,
buckets, debtTerms, assets, valuations, flows, scenarios, alerts, projects,
settings, history, `_journal`.

**Document Intelligence workbook:** documents, batches, mappings, rules,
savedViews, insightStates, expected, `_files` (server-only Drive registry).

A transaction has `date`, `description`, `postings` [{accountId, amount (cents),
tags, items}] that sum to zero, and optional `projectId`, `member`, `incomeClass`,
`docIds`, `locked` (set by hand, never overwritten by rules), `voided`.

Settings records: preferences, taxProfile, budgetSettings, planSettings,
assumptions, retirement, redactTerms, checklist (hidden or not), reviews (date each
review was finished), balanceChecks (date a balance was confirmed).

A job may hold dated pay `changes` (from, gross per pay, contribution rates,
take-home). Field definitions: `engine/facade/src/world.rs`
and `web/src/data/model.ts`. Schema version 1; there are no migrations yet.
