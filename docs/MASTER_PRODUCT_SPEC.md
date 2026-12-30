<!-- The owner's assignment, verbatim. It supersedes the desktop-only and offline-only rules of the earlier desktop application. -->

# PERSONAL WEALTH STUDIO 2.0
## Master Product Rebuild and Implementation Assignment

**Assignment type:** Full application rebuild, modernization and implementation  
**Target platform:** Responsive web application  
**Product classification:** Private household financial intelligence  
**Operating cost:** $0 recurring cost  
**Infrastructure:** GitHub Pages and Google ecosystem only  
**Execution model:** One coordinated implementation assignment with internal milestones

---

# 1. EXECUTIVE DIRECTIVE

Rebuild the existing Personal Wealth Studio / Household Financial Intelligence desktop application into a comprehensive, responsive, document-driven household financial intelligence web application.

This is not simply a desktop-to-web conversion.

The objective is to preserve the valuable financial logic, calculations, requirements and lessons from the existing application while substantially improving accessibility, automation, document ingestion, analytical capabilities, financial decision support and user experience.

The completed application must be accessible from phones, tablets, laptops and desktop computers without requiring a dedicated computer to remain running.

The application is strictly for personal household use. It is not a commercial financial product, enterprise platform, financial advisory service or application intended for public distribution.

The source repository may be public. All personal financial information must remain private and accessible only to explicitly authorized household members.

The application should feel like a thoughtfully designed personal financial companion rather than accounting software, a spreadsheet interface or an administrative dashboard.

The primary outcome is better financial decisions with less manual administrative effort.

---

# 2. OWNER'S FINANCIAL OBJECTIVES

The original financial objectives remain authoritative unless explicitly superseded by this assignment.

The application must help the household:

- Live comfortably within designated baseline household income.
- Prevent supplemental employment income from becoming necessary to maintain ordinary lifestyle expenses.
- Maximize the productive use of supplemental income.
- Build substantial savings and financial reserves.
- Eliminate debt efficiently.
- Prepare for anticipated tax obligations.
- Understand the financial implications of multiple W-2 employers.
- Optimize retirement contributions within applicable limits.
- Maintain sufficient liquidity.
- Understand spending behavior and lifestyle inflation.
- Identify unnecessary expenses and financial inefficiencies.
- Plan remodeling projects and major purchases.
- Compare competing uses of available money.
- Determine when supplemental employment becomes optional.
- Prepare for unexpected financial events.
- Understand long-term retirement readiness.
- Improve overall household financial independence.

The application must do more than report historical spending.

It must explain:

- What happened?
- Why did it happen?
- Is it consistent with household goals?
- What requires attention?
- What opportunities exist?
- What would happen if the household changed its behavior?
- What decisions could produce the greatest measurable financial benefit?

All conclusions must be explainable and traceable to underlying records, calculations and assumptions.

---

# 3. EXECUTION INSTRUCTIONS

Complete this as one coordinated implementation assignment.

Work through the implementation milestones independently. Do not stop after producing a plan, mockup, architecture document or partially functioning prototype.

Deliver a functioning application for owner review.

Routine implementation decisions may be made independently when consistent with this assignment.

Stop and request owner involvement only when:

- Google account authentication or authorization requires owner interaction.
- Deployment permissions are required.
- A necessary source project or asset cannot be located.
- A material security concern cannot be safely resolved.
- A proposed architectural change violates an approved constraint.
- A destructive operation would affect existing owner data or applications.
- A financial assumption requires owner input and cannot safely remain configurable or unknown.

Document decisions, limitations and unresolved issues as work progresses.

Do not claim that an integration, feature, calculation, security control or deployment has been completed unless it has been implemented and verified.

---

# 4. INITIAL AUDIT AND CROSS-PROJECT REUSE

Before implementing replacement functionality, inspect the existing Personal Wealth Studio desktop project, its documentation, requirements, tests, architecture, decision registers and implementation history.

Also inspect available related projects and existing asset libraries.

## 4.1 Reuse candidates

| Project | Potential reusable capabilities |
|---|---|
| Personal Wealth Studio / HFI | Financial engine, ledger, CSV parsing, transaction models, budgets, payroll, taxes, savings, debt, forecasting, retirement, scenario analysis and tests |
| Family Hub | Google authentication, approved email access, Apps Script integration, Google Sheets persistence, GitHub Pages deployment, responsive navigation and synchronization |
| Prosper / Actualize | Camera capture, OCR, document scanning, recognition, extraction, validation, manual corrections and reusable learning patterns |
| Front Porch | Complete themes, visual design system, theme cards, artwork, textures, illustrations, typography and themed components |
| Wayfinder | Backup and restoration, encrypted exports, mobile interaction patterns and data portability |
| Career Finder | Document ingestion, extraction workflows, search, review interfaces, theme selection and reusable components |
| Work Hub | Refresh patterns, diagnostics, synchronization and backup management |
| Existing art libraries | Pregenerated theme cards, art sheets, backgrounds, illustrations, decorative assets and textures |

These are reuse candidates, not assumptions that every capability exists or is suitable.

Inspect the actual implementation.

## 4.2 Reuse rules

- Reuse verified code rather than recreating working functionality unnecessarily.
- Preserve existing financial calculation tests and regression fixtures.
- Prefer existing owner-approved artwork and themes.
- Copy or adapt reusable components into the new project.
- Maintain required license notices and attribution.
- Verify dependency licenses before incorporating code into the public repository.
- Do not introduce live runtime dependencies between household applications.
- Do not connect to another application's database, workbook, Apps Script or private data.
- Do not modify another application to accommodate this rebuild.
- Do not copy credentials, personal records, production configuration or private identifiers from other projects.
- Do not modify or retire the existing desktop application.

Produce a reuse inventory identifying:

- Source project and file.
- Capability.
- Reuse, adaptation, replacement or rejection decision.
- Reason for the decision.
- Licensing implications.
- Required regression tests.

Where an existing capability cannot be located, implement an appropriate replacement and document the gap.

---

# 5. APPROVED ARCHITECTURE

Use the following architecture unless a verified technical limitation requires an alternative within the approved infrastructure boundaries.

## 5.1 Application architecture

- Responsive React and TypeScript web application, preferably leveraging the existing frontend foundation where appropriate.
- GitHub repository containing application source code.
- GitHub Pages hosting the public application shell and static assets.
- Google authentication.
- Server-side approved email address allowlist.
- Dedicated Google Apps Script backend.
- Dedicated private Google Drive folder.
- Dedicated private Google Sheets workbooks.
- Browser-based document parsing, OCR, financial calculations and analytical processing where appropriate.
- Apps Script orchestration, authorized data access, persistence, scheduled processing and backups.
- Installable Progressive Web App functionality where supported.

Evaluate whether existing Rust financial logic can be reused through WebAssembly.

If WebAssembly introduces disproportionate complexity, port verified calculations to TypeScript and establish numerical parity through regression testing.

Do not discard validated financial logic merely because the original implementation used a desktop architecture.

## 5.2 Approved infrastructure providers

The only approved operational infrastructure providers are:

- GitHub.
- Google.

Approved Google services include:

- Google authentication.
- Google Drive.
- Google Sheets.
- Google Apps Script.
- Necessary Google identity and authorization endpoints.

No additional infrastructure providers may be introduced without explicit owner approval.

## 5.3 Prohibited integrations

Do not introduce:

- Bank account connections.
- Plaid or equivalent financial aggregators.
- External financial APIs.
- External AI or LLM APIs.
- Cloud OCR providers outside the approved Google environment.
- Third-party document processing services.
- External databases.
- Additional hosting providers.
- Advertising.
- Analytics trackers.
- Telemetry.
- External crash reporting.
- External font services.
- Runtime CDN dependencies.
- Subscription services.
- Paid API dependencies.
- Automated financial transactions.
- External account synchronization.

Open-source libraries are permitted when appropriately licensed, audited and bundled with the application.

Third-party code is not equivalent to third-party service integration.

Bundle required OCR workers, language models, fonts, icons, WebAssembly binaries and other runtime assets locally or within the approved GitHub environment.

The application must not silently download runtime resources from unapproved domains.

---

# 6. GOOGLE PROJECT ACCOUNT AND APPLICATION ISOLATION

Use the same existing Google project account that owns the Family Hub infrastructure.

Create completely independent infrastructure for Personal Wealth Studio.

## 6.1 Required isolation

Create separate:

- Google Drive root folder.
- Google Sheets workbooks.
- Google Apps Script project.
- Apps Script deployment.
- Script properties.
- Application configuration.
- Authentication allowlist.
- Scheduled triggers.
- Backup location.
- Repository.
- GitHub Pages deployment.
- Application-specific identifiers.

Do not modify Family Hub's existing infrastructure.

Do not reuse Family Hub's production credentials, access list, spreadsheet identifiers or deployment configuration.

Reuse implementation patterns only.

All financial operations must be restricted to explicitly configured Personal Wealth Studio resources.

Do not expose generic backend operations that allow arbitrary Drive file access, spreadsheet access or Apps Script execution.

Recognize that sharing a Google account creates shared account-level security and quota risks even when applications are logically isolated.

Monitor and minimize interference with Family Hub.

---

# 7. GOOGLE DRIVE STRUCTURE

Create an independent private folder structure.

```text
Personal Wealth Studio/
├── 01 - Inbox/
├── 02 - Processed Documents/
│   ├── Bank Statements/
│   ├── Credit Cards/
│   ├── Payroll/
│   ├── Receipts/
│   ├── Loans and Mortgages/
│   ├── Investments and Retirement/
│   ├── Taxes/
│   ├── Bills and Insurance/
│   └── Other/
├── 03 - Needs Review/
├── 04 - Data/
│   ├── Wealth Studio - Financial Data
│   └── Wealth Studio - Document Intelligence
├── 05 - Backups/
└── 06 - Exports/
```

The owner should primarily interact with the Inbox.

The application should handle document classification, processing status and organization.

Do not require the owner to manually organize financial documents by institution, month or document type.

Support configurable document retention policies.

Never permanently delete original documents automatically by default.

Document moves must be recoverable and must not break source references.

---

# 8. AUTHENTICATION AND AUTHORIZATION

## 8.1 Google authentication

Use verified Google identity.

Access must be restricted to explicitly approved email addresses.

The public frontend must not contain the approved email address list.

Store authorization configuration privately within the Google backend environment.

Do not trust:

- Email addresses supplied by frontend requests.
- Client-side authorization flags.
- Hidden navigation elements.
- Browser storage values.
- Unverified identity tokens.
- Obscure deployment URLs.

Verify identity and authorization server-side for every protected operation.

Validate relevant token properties, including issuer, audience, expiration and verified email status, according to the selected Google authentication architecture.

Evaluate and prove that the selected GitHub Pages and Apps Script deployment arrangement supports secure authentication, authorized requests, browser compatibility and session handling.

Do not assume Family Hub's existing login implementation is sufficient for financial information.

## 8.2 Household access

Support individual authorized Google accounts.

Provide:

- Owner role.
- Household editor role.
- Read-only role.

Default household members may have equal financial management capabilities where configured by the owner.

Owner-specific administrative controls should govern authorization, infrastructure configuration and destructive operations.

Support individual preferences and shared household financial records.

Support personal and shared scenarios and saved analytical views.

Revoking an account must prevent subsequent protected operations.

## 8.3 Security acceptance requirements

An unauthorized visitor must not be able to retrieve or modify financial information by:

- Visiting the public website.
- Discovering the Apps Script endpoint.
- Calling the backend directly.
- Modifying frontend JavaScript.
- Forging an email address.
- Manipulating request parameters.
- Supplying another file or spreadsheet identifier.
- Replaying invalid or expired authorization information.
- Bypassing the visible login screen.

Test these scenarios explicitly.

If the intended architecture cannot enforce these requirements, do not deploy an insecure workaround.

---

# 9. PRIVACY AND DATA HANDLING

## 9.1 Privacy boundaries

| Environment | Permitted information |
|---|---|
| Public GitHub | Source code, generic templates, bundled assets, documentation and synthetic fixtures |
| Browser memory | Temporary authorized financial processing |
| Private Google Drive | Owner-approved, redacted financial documents |
| Private Google Sheets | Sanitized structured financial records, learned rules and household preferences |
| Private Apps Script configuration | Approved email addresses, resource identifiers and required private configuration |
| Other applications | No access |
| Unapproved external services | No access |

The owner accepts storing readable, sanitized financial records in private Google Sheets.

Custom end-to-end encryption of the operational database is not required.

This does not eliminate the need for access controls, secure handling, backups and restricted sharing.

## 9.2 Sensitive information exclusions

Do not intentionally retain:

- Full credit card numbers.
- Social Security numbers.
- Full bank account numbers.
- Routing numbers.
- Government identification numbers.
- Employee identification numbers.
- Taxpayer identification numbers.
- Bank login credentials.
- Authentication secrets.
- Unnecessary personal addresses.
- Unnecessary identifying document metadata.

Use internal application-generated identifiers for relationships and deduplication.

Use configurable aliases for household members, employers and financial accounts where appropriate.

Retain necessary financial information such as:

- Dates.
- Amounts.
- Merchants.
- Financial institution names.
- Account types and nicknames.
- Balances.
- Interest rates.
- Payroll amounts.
- Tax amounts.
- Transaction descriptions after sanitization.
- Receipt line items.
- Financial categories.
- Financial planning assumptions.

## 9.3 Document redaction

Support two ingestion workflows:

1. The owner manually redacts documents before placing them in Google Drive.
2. The owner uploads through the application and optionally performs local sensitive-data detection and redaction before transmission.

Where practical, leverage existing Prosper document scanning and OCR functionality.

Provide:

- Sensitive field detection.
- Reviewable redaction suggestions.
- Reusable redaction rules for known document templates.
- Local processing before upload.
- Preview of the sanitized output.
- Secondary validation before structured records are committed.

True redaction must remove underlying information rather than merely obscure it visually.

Consider hidden spreadsheet content, PDF text layers, comments, document properties and embedded metadata.

Do not promise universal automated redaction.

If a format cannot be safely sanitized, require manual redaction or reject that upload path.

Never silently upload an original document when redaction was requested.

Documents uploaded directly to Drive are already within Google's storage environment. Secondary scanning cannot retroactively prevent their initial upload.

Make this distinction clear.

## 9.4 Additional security controls

Implement proportionate safeguards:

- Server-side authorization.
- Input validation.
- Output sanitization.
- Spreadsheet formula injection prevention.
- Cross-site scripting prevention.
- Appropriate content security policies where supported.
- Restricted network destinations.
- Sensitive logging prevention.
- Safe session handling.
- Dependency auditing.
- Repository secret scanning.
- Import rollback.
- Revision checks and write locking.
- Backup and restore.
- Safe application updates.
- Minimal persistent browser storage of sensitive data.

Do not persist private financial responses in service-worker caches.

Do not include financial information in URL query strings, analytics events, diagnostic exports or public build artifacts.

Use synthetic data only during development and testing.

Real financial information must not be supplied to Claude, external development tools or external AI services.

---

# 10. DATA ARCHITECTURE

Use Google Sheets as structured persistence, not as the primary financial calculation engine.

The application should maintain relational-style logical entities with stable internal identifiers.

Avoid implementing the financial engine as spreadsheet formulas.

## 10.1 Financial Data workbook

Support logical entities for:

- Accounts.
- Ledger entries.
- Transactions.
- Transaction splits.
- Account balance history.
- Categories and subcategories.
- Merchants.
- Household members.
- Employers.
- Income sources.
- Payroll records.
- Tax planning.
- Contribution tracking.
- Budgets.
- Recurring bills.
- Debts.
- Savings goals.
- Investments.
- Retirement accounts.
- Financial scenarios.
- Life events.
- Projects.
- Household settings.
- Financial assumptions.
- Significant change history.

Preserve the existing double-entry accounting foundation or an equivalently validated financial model.

Do not introduce financial inaccuracies through architectural simplification.

## 10.2 Document Intelligence workbook

Support logical entities for:

- Document registry.
- Document types.
- Document templates.
- Extracted fields.
- Receipt line items.
- Source document relationships.
- Import batches.
- Merchant aliases.
- Classification rules.
- Correction history.
- Redaction rules.
- Review queue.
- Processing history.
- Reconciliation records.
- Expected documents.
- Saved analytical views.
- Insight history.
- Processing configuration.

These are logical entities, not mandatory physical spreadsheet tabs.

Consolidate physical tables when justified by performance, integrity and maintainability.

Avoid unnecessary duplication between workbooks.

## 10.3 Data integrity

Implement:

- Stable record identifiers.
- Referential integrity validation.
- Schema versioning.
- Migration handling.
- Consistent monetary precision.
- Explicit currency handling.
- Revision tracking.
- Idempotent imports.
- Duplicate prevention.
- Atomic-equivalent staged commits.
- Recovery from partial failures.
- Reconciliation.
- Import reversal.
- Manual correction preservation.

Google Sheets does not provide conventional database transactions across workbooks.

Implement a recoverable staging and commit strategy that prevents partially imported records from being treated as finalized financial data.

Never silently interpret missing or unknown financial values as zero.

---

# 11. DOCUMENT-FIRST INGESTION ENGINE

The document ingestion engine is a central product capability, not an optional import utility.

The owner should be able to place financial documents in Google Drive or upload them through the application.

The system should discover, identify, extract, validate, classify, reconcile and organize those documents.

## 11.1 Supported formats

Implement support appropriate to the format and available extraction technology:

- CSV.
- XLSX.
- XLS where practical.
- Google Sheets.
- Digital PDF.
- Scanned PDF.
- DOCX.
- DOC where practical.
- Google Docs.
- TXT.
- JPG.
- JPEG.
- PNG.
- Other commonly supported image formats where practical.

Unsupported or unreadable documents must enter the review queue with a meaningful explanation.

Do not imply that arbitrary document formats can always be understood accurately.

## 11.2 Supported document types

Recognize and extract useful information from:

- Bank statements.
- Credit card statements.
- Transaction exports.
- Paystubs.
- W-2 forms.
- Tax documents and returns.
- Store receipts.
- Online purchase receipts.
- Mortgage statements.
- Loan statements.
- Retirement statements.
- Investment statements.
- Utility bills.
- Insurance documents.
- Medical bills.
- Subscription invoices.
- Property-related expenses.
- Financial planning documents.
- Other recognizable household financial records.

Recognize document types based on contents, structure and learned templates, not solely filenames.

## 11.3 Extraction strategy

Use a layered approach:

1. Structured data parsing.
2. Known document templates.
3. Learned field mappings.
4. Table and layout recognition.
5. Financial keyword and pattern recognition.
6. OCR.
7. Human review.

Potential libraries include:

- Papa Parse.
- SheetJS Community Edition or an appropriate maintained equivalent.
- PDF.js.
- Mammoth.js.
- Tesseract.js.
- Fuse.js.
- Existing Prosper extraction components.

Audit licensing, maintenance status, browser compatibility, network behavior and bundle size before selecting libraries.

Use existing project implementations where appropriate.

Do not introduce external document processing services.

## 11.4 Processing lifecycle

Support document statuses such as:

- Discovered.
- Pending processing.
- Processing.
- Extracted.
- Needs review.
- Ready to commit.
- Processed.
- Matched.
- Duplicate.
- Failed.
- Unsupported.
- Reversed.

Maintain source references, processing history and meaningful error descriptions.

Support:

- Bulk document ingestion.
- Historical statement ingestion.
- Multiple-file uploads.
- Drag and drop.
- Mobile camera capture.
- Receipt photographs.
- Immediate manual processing.
- Scheduled discovery.
- Safe retry.
- Reprocessing.
- Processing cancellation where practical.
- Resumable processing.
- Duplicate document detection.
- Document search.
- Source document access.
- Expected statement tracking.
- Missing statement detection.

Do not require the owner to repeatedly import the same documents.

## 11.5 Background processing limitations

Apps Script may discover and process supported structured files while the browser is closed.

Browser-based OCR and complex parsing may require an authorized application session.

Design the system to queue work appropriately.

Do not claim that browser-only processing continues after the browser is closed.

Provide clear processing status and an efficient way to resume pending work.

---

# 12. CSV AND STRUCTURED STATEMENT IMPORT

Implement a highly capable financial statement importer.

Support:

- Multiple institutions.
- Multiple account types.
- Bulk CSV uploads.
- Automatic delimiter recognition.
- Column detection.
- Date format recognition.
- Amount format recognition.
- Separate debit and credit columns.
- Signed transaction amounts.
- Header variations.
- Saved institution-specific mappings.
- Account assignment.
- Import previews.
- Transaction categorization.
- Merchant normalization.
- Overlapping statement periods.
- Duplicate detection.
- Transfer matching.
- Credit card payment matching.
- Refund recognition.
- Reversal recognition.
- Reconciliation.
- Opening and closing balance checkpoints.
- Import coverage tracking.
- Import rollback.

When the owner corrects a column mapping, offer to remember it for future statements from the same institution or document format.

Preserve enough sanitized source information to explain import decisions.

Do not retain unnecessary original account identifiers.

---

# 13. PERSISTENT LEARNING ENGINE

Build a household-specific learning engine that improves through owner corrections.

No external AI service is permitted.

Use deterministic rules, pattern recognition, historical mappings, statistical evidence and explicit owner preferences.

## 13.1 Learning capabilities

Remember approved corrections involving:

- Merchant normalization.
- Category assignment.
- Subcategory assignment.
- Account recognition.
- Employer recognition.
- Income classification.
- Document type recognition.
- CSV column mappings.
- Document field mappings.
- Receipt product classification.
- Recurring expense recognition.
- Transfer recognition.
- Duplicate matching.
- Redaction preferences.
- Project assignment.

## 13.2 Correction behavior

When a user changes a classification, provide appropriate options:

- Correct this record only.
- Remember for future matching records.
- Preview and apply to historical matching records.
- Create a conditional rule.
- Create an exception to an existing rule.

Do not automatically generalize every manual correction.

For example, a single merchant may sell groceries, clothing, remodeling materials and household supplies.

Support conditional rules using relevant attributes:

- Merchant.
- Description.
- Account.
- Document type.
- Amount or amount range.
- Product description.
- Recurrence.
- Project.
- Other validated transaction attributes.

## 13.3 Rule management

Provide:

- Rule priorities.
- Rule scope.
- Exceptions.
- Conflict detection.
- Confidence indicators.
- Explanation of applied rules.
- Rule testing against existing records.
- Historical impact preview.
- Enable and disable controls.
- Editing.
- Undo.
- Correction history.

Explicit manual corrections must take precedence over inferred classifications unless the owner authorizes a replacement.

Reprocessing must not overwrite confirmed manual corrections.

Confidence indicators must represent actual rule evidence or validation status, not invented statistical certainty.

---

# 14. CROSS-DOCUMENT RECONCILIATION

Prevent financial double counting when multiple documents describe the same underlying event.

Examples:

- A receipt and corresponding credit card transaction.
- A paystub and corresponding bank deposit.
- A mortgage statement and corresponding bank payment.
- A credit card payment and corresponding account transfer.
- An investment contribution and corresponding payroll deduction.
- A loan statement and corresponding payment.
- A refund receipt and corresponding account credit.

A receipt should enrich an existing transaction with line-item details rather than create a second expense.

A paystub should enrich income and withholding information rather than duplicate deposited income.

Support:

- Matching by date.
- Matching by amount.
- Merchant normalization.
- Account relationships.
- Configurable matching windows.
- Split payments.
- Partial payments.
- Refunds.
- Ambiguous match review.
- One-to-many relationships where appropriate.
- Manual linking and unlinking.
- Source precedence rules.
- Reconciliation history.

Maintain traceability to all supporting documents.

Do not automatically merge ambiguous financial events.

---

# 15. CORE FINANCIAL MANAGEMENT

Preserve and enhance the original desktop application's financial capabilities.

## 15.1 Accounts and transactions

Support:

- Checking.
- Savings.
- Credit cards.
- Loans.
- Mortgages.
- Retirement accounts.
- Investment accounts.
- Cash.
- Other configurable accounts.

Provide:

- Account balances.
- Balance history.
- Transaction history.
- Transaction search.
- Merchant normalization.
- Categories and subcategories.
- Transaction splits.
- Tags.
- Project assignments.
- Manual transactions.
- Transfers.
- Refunds.
- Reversals.
- Bulk editing.
- Reconciliation.
- Account exclusion controls.
- Account archiving.

## 15.2 Income management

Distinguish:

- Baseline household income.
- Supplemental employment income.
- Other income.
- One-time income.
- Transfers.
- Reimbursements.
- Refunds.

Allow configurable baseline income sources.

The original goal is to avoid increasing ordinary lifestyle dependence on supplemental employment.

Track:

- Baseline income utilization.
- Supplemental income retention.
- Income allocation.
- Income volatility.
- Employment end dates.
- Income dependency.
- Household income composition.

## 15.3 Budgeting

Support:

- Monthly budgets.
- Annual budgets.
- Paycheck-based planning.
- Category budgets.
- Flexible and strict targets.
- Historical spending-based suggestions.
- Optional spending ceilings.
- Irregular annual expenses.
- Sinking funds.
- Budget rollover where configured.
- Budget versus actual comparisons.
- Budget versus forecast comparisons.
- Safe-to-spend calculations.

Distinguish committed funds, available funds, unallocated funds and reserved funds.

Do not treat account balances as entirely available for discretionary spending.

## 15.4 Bills and recurring obligations

Support:

- Recurring bill detection.
- Manual recurring bills.
- Due dates.
- Expected amounts.
- Payment frequency.
- Variable bill amounts.
- Subscription tracking.
- Upcoming obligations.
- Payment matching.
- Price increases.
- Missed or unusual payments.
- Cash flow implications.

---

# 16. PAYROLL, TAX AND CONTRIBUTION INTELLIGENCE

Preserve the original multi-employer W-2 planning requirements.

Bank deposits alone do not establish gross pay, withholding or contribution amounts.

Use paystubs, W-2s, manual checkpoints and validated assumptions.

## 16.1 Payroll

Track:

- Gross pay.
- Net pay.
- Federal withholding.
- Social Security withholding.
- Medicare withholding.
- Additional Medicare withholding.
- Applicable state payroll deductions.
- Retirement contributions.
- Employer matching.
- Health insurance deductions.
- HSA contributions.
- FSA contributions.
- Other payroll deductions.
- Year-to-date values.
- Pay frequencies.
- Employer-specific records.

Support multiple simultaneous employers.

## 16.2 Tax planning

Support applicable:

- Federal income tax estimates.
- Filing status.
- Household income.
- Taxable income.
- Standard or itemized deduction assumptions.
- Tax credits where supported.
- Withholding estimates.
- Estimated tax payments.
- Tax reserves.
- Underwithholding risk.
- Safe harbor calculations.
- W-4 adjustment scenarios.
- Excess Social Security withholding.
- Additional Medicare tax considerations.
- Washington-specific payroll programs.
- Applicable Washington capital gains excise tax considerations.

Use year-versioned reference data.

Document authoritative sources, effective dates, calculation assumptions and known exclusions.

No live tax or financial APIs are permitted.

Reference updates may be maintained through reviewed application releases or authorized configuration updates.

Never present incomplete tax calculations as guaranteed liabilities.

## 16.3 Retirement contribution monitoring

Support applicable limits and rules for:

- 401(k).
- Traditional IRA.
- Roth IRA.
- HSA.
- FSA.
- Employer contributions.
- Catch-up contributions.
- Shared employee contribution limits across employers.
- Relevant employer-plan distinctions.
- Contribution eligibility.
- Income-related restrictions where supported.

Identify potential contribution limit issues.

Clearly distinguish employee contributions, employer contributions and applicable combined limits.

---

# 17. SAVINGS AND DEBT OPTIMIZATION

## 17.1 Savings

Support:

- Emergency funds.
- Tax reserves.
- Remodeling goals.
- Major purchases.
- Vacation goals.
- Other configurable savings goals.
- Target amounts.
- Target dates.
- Priority levels.
- Contribution schedules.
- Funding sources.
- Progress tracking.
- Forecast completion dates.
- Funding shortfalls.

## 17.2 Debt

Support:

- Outstanding balances.
- Interest rates.
- Minimum payments.
- Payment schedules.
- Loan terms.
- Promotional rates where applicable.
- Debt exclusions.
- Principal and interest allocation.
- Payoff forecasts.
- Additional payment scenarios.

Support strategy comparisons:

- Avalanche.
- Snowball.
- Custom priorities.
- Hybrid strategies.
- Concurrent savings and debt repayment.

Do not assume all debts should be aggressively repaid.

Respect configured debt exclusions, liquidity needs, tax reserves and household priorities.

## 17.3 Allocation simulator

Allow the owner to compare competing uses of available funds.

Examples:

- Additional debt payments.
- Emergency savings.
- Tax reserves.
- Retirement contributions.
- Remodeling.
- Investment contributions.
- Other goals.

Show:

- Estimated interest avoided.
- Changes to payoff dates.
- Changes to savings completion dates.
- Liquidity impact.
- Cash flow impact.
- Relevant tax assumptions.
- Opportunity costs.
- Trade-offs.
- Sensitivity to uncertain assumptions.

Do not automatically execute financial decisions.

---

# 18. CASH FLOW AND FINANCIAL FORECASTING

Provide account-level and household-level forecasts.

Support:

- Expected income.
- Scheduled obligations.
- Debt payments.
- Savings contributions.
- Tax reserves.
- Retirement contributions.
- Irregular expenses.
- Planned purchases.
- Life events.
- Employment changes.
- Historical spending patterns.

Identify:

- Potential negative balances.
- Cash flow shortfalls.
- Upcoming liquidity constraints.
- Funding gaps.
- Excess unallocated funds.
- Projected goal completion.
- Potential reserve deficiencies.

Support multiple time horizons.

Distinguish actual, scheduled, estimated and scenario-generated values.

Avoid double counting transfers, obligations or scenario expenses.

Provide transparent assumptions and editable inputs.

---

# 19. EMPLOYMENT INDEPENDENCE

Create a dedicated financial planning capability for determining when supplemental employment becomes optional.

This is a primary product objective.

Show:

- Ordinary household expenses.
- Baseline household income.
- Required obligations.
- Supplemental income.
- Current lifestyle dependency.
- Baseline income coverage.
- Required emergency reserves.
- Tax reserve status.
- Debt repayment requirements.
- Retirement contribution impact.
- Savings goal impact.
- Projected cash flow without supplemental employment.

Support scenarios such as:

- Ending one supplemental job.
- Ending multiple supplemental jobs.
- Reduced working hours.
- Temporary employment gaps.
- Reduced compensation.
- Increased household expenses.
- Changes to debt payments.
- Changes to savings contributions.

Identify conditions that would need to be satisfied before supplemental employment becomes financially optional.

Show the financial trade-offs rather than presenting a single opaque readiness score.

---

# 20. SCENARIO AND LIFE EVENT PLANNING

Support configurable what-if scenarios.

Examples:

- Employment loss.
- Ending supplemental employment.
- Compensation changes.
- Remodeling projects.
- Vehicle purchases.
- Vacations.
- Large medical expenses.
- Unexpected repairs.
- Mortgage changes.
- Debt payoff acceleration.
- Increased retirement contributions.
- Changes in tax withholding.
- Retirement timing.
- Inflation changes.
- Investment return changes.

Allow scenarios to be:

- Created.
- Edited.
- Duplicated.
- Compared.
- Saved.
- Shared within the household where authorized.
- Deleted without modifying actual financial records.

Compare scenarios side by side.

Show changes to:

- Cash flow.
- Liquidity.
- Debt payoff.
- Savings.
- Taxes.
- Net worth.
- Retirement readiness.
- Employment independence.

Scenario calculations must never silently alter actual transactions or balances.

---

# 21. WEALTH AND RETIREMENT

Preserve verified functionality from the original wealth and retirement modules.

Support:

- Net worth.
- Assets.
- Liabilities.
- Historical net worth.
- Investment holdings.
- Retirement account balances.
- Contributions.
- Manual valuations.
- Asset allocation where supported.
- Retirement income estimates.
- Social Security estimates.
- Spousal and survivor considerations where supported.
- Required minimum distributions.
- Roth conversion scenarios.
- Retirement withdrawal planning.
- Inflation assumptions.
- Investment return assumptions.
- Monte Carlo simulations where supported by validated existing logic.

Do not introduce live market data integrations.

Use manually supplied values and imported statements.

Clearly identify stale valuations.

Distinguish estimates from guaranteed outcomes.

Document simulation assumptions and limitations.

---

# 22. FULL BI-STYLE FINANCIAL EXPLORER

The owner is comfortable with business intelligence and analytical tools.

Provide a genuinely interactive financial analysis workspace rather than a collection of fixed charts.

## 22.1 Analytical dimensions

Support slicing and grouping by relevant dimensions:

- Date.
- Month.
- Quarter.
- Year.
- Category.
- Subcategory.
- Merchant.
- Account.
- Account type.
- Household member.
- Employer.
- Income source.
- Income classification.
- Transaction type.
- Necessity.
- Discretionary status.
- Frequency.
- Recurring status.
- Project.
- Tags.
- Document type.
- Product.
- Other supported financial attributes.

## 22.2 Measures

Support measures such as:

- Total spending.
- Total income.
- Net cash flow.
- Transaction count.
- Average transaction amount.
- Savings rate.
- Debt reduction.
- Budget variance.
- Spending growth.
- Purchase frequency.
- Merchant frequency.
- Recurring expense growth.
- Discretionary spending percentage.
- Baseline income utilization.
- Supplemental income retention.
- Lifestyle dependency.
- Goal funding.
- Net worth changes.

Maintain consistent measure definitions.

Avoid double counting transfers, receipt line items and linked documents.

## 22.3 Analytical functionality

Provide:

- Multi-select slicers.
- Cross-filtering.
- Dynamic grouping.
- Drill-down.
- Drill-through to underlying transactions.
- Configurable pivot tables.
- Rows, columns and measures.
- Custom date ranges.
- Month-over-month comparisons.
- Year-over-year comparisons.
- Rolling 30-, 90-, 180- and 365-day periods.
- Top N analysis.
- Sorting.
- Search.
- Saved views.
- Personal report preferences.
- Actual versus budget comparisons.
- Actual versus forecast comparisons.
- Exclusion of one-time expenses.
- Filtered CSV exports.
- Clear filter state.
- Reset filters.

Provide curated reports for everyday use and a more advanced Explore workspace for detailed analysis.

## 22.4 Analytical performance

Do not query Google Sheets every time a user changes a slicer.

Retrieve authorized datasets efficiently.

Perform interactive analysis in browser memory where practical.

Evaluate:

- TanStack Table.
- Apache ECharts.
- Existing charting components.
- Efficient in-memory aggregation.
- DuckDB-Wasm only if justified by actual performance requirements.

Avoid unnecessary infrastructure and dependency complexity.

---

# 23. FINANCIAL INTELLIGENCE ENGINE

Build an explainable financial opportunity and insight engine.

Use validated calculations, configurable thresholds, historical comparisons and household-specific goals.

No external LLM is required.

## 23.1 Insight categories

Identify opportunities and risks involving:

- Lifestyle inflation.
- Baseline income dependency.
- Supplemental income utilization.
- Unnecessary recurring expenses.
- Subscription price increases.
- Unusual spending.
- Category spending growth.
- Merchant concentration.
- Duplicate charges.
- Budget overruns.
- Savings shortfalls.
- Tax reserve shortfalls.
- Debt interest costs.
- Retirement contribution gaps.
- Potential contribution limit issues.
- Liquidity risks.
- Upcoming large obligations.
- Unallocated cash.
- Missing financial documents.
- Stale account balances.
- Incomplete financial records.
- Goal delays.
- Employment independence progress.

## 23.2 Insight presentation

Every material insight should provide:

- What was detected.
- Why it matters.
- Supporting evidence.
- Estimated financial impact where calculable.
- Relevant assumptions.
- Data completeness considerations.
- Suggested actions.
- Links to underlying transactions or calculations.
- Relevant scenario simulation where appropriate.

Allow insights to be acknowledged, dismissed, revisited or marked as resolved.

Avoid repeatedly surfacing dismissed insights unless material conditions change.

Do not invent estimated savings or financial benefits.

## 23.3 Monthly financial briefing

Generate a personalized monthly briefing using deterministic narrative templates.

Include relevant:

- Income changes.
- Spending changes.
- Net worth changes.
- Debt reduction.
- Savings progress.
- Supplemental income retention.
- Baseline income utilization.
- Tax reserve status.
- Upcoming obligations.
- Financial opportunities.
- Risks.
- Data completeness.
- Progress toward financial independence.

The briefing should be understandable without requiring the owner to interpret numerous charts.

---

# 24. RECEIPT AND DOCUMENT-LEVEL ANALYTICS

Leverage detailed financial documents to provide additional intelligence.

Support where sufficient data exists:

- Product-level spending.
- Grocery price history.
- Merchant price comparisons.
- Unit-price comparisons.
- Purchase frequency.
- Receipt-level transaction splits.
- Utility usage and rate trends.
- Insurance premium changes.
- Subscription price changes.
- Mortgage principal and interest trends.
- Historical payroll comparisons.
- Tax document completeness.
- Purchase history.
- Warranty tracking where supported by extracted information.

Do not compare products as equivalent when quantities, units, sizes or product identities are materially different.

Make data limitations visible.

## 24.1 Project-based expense tracking

Support configurable household projects, including remodeling.

A transaction may have both a financial category and a project assignment without duplicating the expense.

Provide:

- Project budgets.
- Actual spending.
- Remaining budgets.
- Project-specific merchants.
- Receipts.
- Planned expenses.
- Forecast completion costs.
- Project-level analytical views.

---

# 25. DOCUMENT CENTER

Create a dedicated Documents workspace.

Provide:

- New document count.
- Processing status.
- Pending review count.
- Missing expected documents.
- Processing failures.
- Recent documents.
- Search.
- Filters.
- Document type grouping.
- Source document access.
- Extracted information previews.
- Manual correction.
- Classification review.
- Duplicate review.
- Reconciliation review.
- Reprocessing.
- Import reversal.
- Rule management.
- Processing history.
- Mobile receipt capture.
- Bulk import.

Prioritize exceptions requiring owner attention.

Successfully processed documents should not require unnecessary manual review.

Provide clear explanations when information cannot be extracted reliably.

---

# 26. DATA QUALITY AND COMPLETENESS

Create a financial data quality capability.

Track:

- Missing statement periods.
- Missing expected documents.
- Unreconciled accounts.
- Duplicate candidates.
- Unclassified transactions.
- Uncertain classifications.
- Unmatched receipts.
- Unmatched transfers.
- Stale balances.
- Missing payroll checkpoints.
- Missing tax assumptions.
- Incomplete contribution records.
- Invalid relationships.
- Processing failures.
- Conflicting records.

Provide account-level import coverage and historical completeness.

Clearly indicate when incomplete information affects financial conclusions.

Do not display misleadingly precise forecasts based on materially incomplete data.

---

# 27. USER EXPERIENCE AND NAVIGATION

Design a responsive application optimized for both quick mobile interactions and detailed desktop analysis.

Use six primary destinations.

| Destination | Purpose |
|---|---|
| Home | Financial position, priorities, opportunities and monthly briefing |
| Money | Transactions, accounts, income, payroll, bills and budgets |
| Explore | Interactive financial analytics, reports, slicers and pivots |
| Plan | Savings, debt, taxes, projects, scenarios and employment independence |
| Wealth | Net worth, investments, retirement and long-term projections |
| Documents | Document ingestion, receipts, statements, processing and learned rules |

Place settings, themes, household administration, backups and diagnostics under an appropriate profile or settings menu.

## 27.1 Mobile experience

Prioritize:

- Quick financial overview.
- Immediate priorities.
- Receipt capture.
- Document upload.
- Transaction search.
- Classification corrections.
- Upcoming bills.
- Goal progress.
- Simple scenario adjustments.
- Fast access to financial information.

Avoid:

- Excessive scrolling.
- Repeated cards.
- Desktop tables squeezed onto phones.
- Nested navigation.
- Unnecessary forms.
- Dense administrative interfaces.
- Excessive visual noise.

Use responsive tables, expandable details, appropriate bottom sheets and touch-friendly controls.

## 27.2 Desktop experience

Prioritize:

- Detailed analytical exploration.
- Side-by-side scenario comparisons.
- Financial planning.
- Bulk document review.
- Efficient transaction editing.
- Advanced filters.
- Pivot analysis.
- Keyboard-friendly interactions.

Use screen space intelligently.

Do not merely enlarge the mobile layout.

## 27.3 Interaction principles

- Make common actions immediately accessible.
- Reduce unnecessary clicks.
- Prefer meaningful financial questions over subsystem terminology.
- Reveal complexity progressively.
- Provide clear empty states.
- Explain missing information.
- Avoid unnecessary confirmations for reversible actions.
- Require appropriate confirmation for destructive or high-impact actions.
- Preserve filters and user preferences where appropriate.
- Provide useful feedback for processing and synchronization.

---

# 28. VISUAL DESIGN AND THEMES

Reuse the complete theme approach from Front Porch and other existing owner-approved applications.

Do not build a generic administrative dashboard with interchangeable accent colors.

## 28.1 Existing assets

Locate and evaluate:

- Existing theme cards.
- Pregenerated art sheets.
- Background illustrations.
- Decorative artwork.
- Textures.
- Icons.
- Typography.
- Design tokens.
- Existing themed components.
- Light and dark mode implementations.

Prefer existing artwork and assets over generating replacements.

Verify that assets may be included in the public repository.

Do not expose private or unrelated owner assets.

## 28.2 Theme system

Implement a unified theme architecture.

Candidate directions include existing owner-approved equivalents of:

- Woodland.
- Botanical.
- Golden Hour.
- Stillwater or other suitable existing themes.

Do not invent unnecessary new themes if suitable existing assets are available.

Themes should influence:

- Backgrounds.
- Cards.
- Navigation.
- Typography.
- Illustrations.
- Decorative details.
- Chart palettes.
- Empty states.
- Dialogs.
- Theme previews.
- Light and dark modes.

Provide a visual theme selection experience using existing theme cards where practical.

## 28.3 Visual quality

The application should feel:

- Warm.
- Refined.
- Calm.
- Personal.
- Modern.
- Cohesive.
- Intentionally designed.

Avoid:

- Windows 95-style interfaces.
- Generic enterprise dashboards.
- Excessive borders.
- Endless identical cards.
- Overly decorative financial charts.
- Distracting animations.
- Low-contrast text.
- Artwork behind important financial values.

The analytical workspace should remain clean and readable regardless of theme.

Use consistent semantic colors for financial states.

Do not rely on color alone to communicate financial risks, gains, losses or statuses.

## 28.4 Accessibility

Support:

- Appropriate contrast.
- Keyboard navigation.
- Visible focus states.
- Accessible form labels.
- Screen-reader-compatible controls.
- Reduced motion preferences.
- Touch-friendly targets.
- Readable financial tables and charts.

---

# 29. AUTOMATION AND SCHEDULING

Implement configurable automation.

Initial proposed defaults:

| Activity | Frequency |
|---|---|
| Discover new Drive documents | Approximately every 15 minutes |
| Process supported structured files | When discovered |
| Complex browser-based extraction | During an authorized application session |
| Refresh financial data | On application open and after changes |
| Check missing statements | Daily |
| Check upcoming bills | Daily |
| Refresh financial insights | After relevant data changes |
| Create backups | Daily when data has changed |
| Generate monthly briefing | Beginning of each month |
| Immediate document processing | Manual action |

Validate actual Google service quotas and execution limits.

Adjust frequencies when necessary to preserve reliability and avoid interfering with Family Hub.

Support resumable jobs and processing checkpoints.

Avoid creating unnecessary triggers.

Provide diagnostics for:

- Trigger status.
- Processing queues.
- Quota-related failures.
- Last successful processing.
- Last successful backup.
- Synchronization failures.

Notifications should be primarily in-app.

Any optional Google-based email notifications must be explicitly enabled, avoid sensitive financial details and remain within approved infrastructure.

---

# 30. BACKUP, RESTORE AND PORTABILITY

Implement practical household-level recovery.

Support:

- Versioned backups.
- Google Drive backup storage.
- Backup manifests.
- Backup validation.
- Restore previews.
- Restore confirmation.
- Schema compatibility checks.
- Recovery from interrupted imports.
- Recovery from accidental changes.
- Downloadable financial exports.
- Downloadable encrypted backups where practical.
- Complete data portability.

Evaluate existing Wayfinder and desktop backup implementations.

Preserve relevant encryption and recovery compatibility where practical.

Do not require a separate application passphrase for ordinary Google-authenticated usage.

An optional encrypted portable backup may use an owner-selected passphrase.

Do not rely solely on Google Sheets version history as the recovery mechanism.

Test restoration using synthetic data.

Never overwrite production data during development testing.

---

# 31. PERFORMANCE AND RELIABILITY

Design for realistic household-scale financial history, including multiple accounts and years of transactions and documents.

Use:

- Batched Google Sheets reads and writes.
- Efficient data retrieval.
- In-memory analytical processing.
- Pagination or virtualization where appropriate.
- Lazy loading.
- Background processing where supported.
- Resumable imports.
- Revision checks.
- Write locking.
- Idempotent operations.
- Meaningful error recovery.

Measure actual performance.

Avoid unnecessary requests and expensive recalculation.

Do not load every original document into browser memory simultaneously.

Ensure financial calculations remain responsive during document processing.

Provide appropriate loading, empty, error and retry states.

Do not silently discard user changes when synchronization fails.

---

# 32. IMPLEMENTATION MILESTONES

Complete the following milestones within this coordinated assignment.

## Milestone 1 — Audit and reuse inventory

- Inspect existing desktop application.
- Inspect related projects and reusable assets.
- Identify existing financial requirements and validated calculations.
- Identify reusable authentication, OCR, backup and theme components.
- Verify licenses.
- Establish baseline tests.
- Identify technical risks.
- Update architecture and product documentation.

## Milestone 2 — Web and Google foundation

- Establish separate web project.
- Implement responsive application shell.
- Establish theme architecture.
- Implement secure authentication.
- Implement server-side authorization.
- Create independent Apps Script.
- Implement Google Drive and Sheets persistence.
- Create setup and initialization tooling.
- Validate application isolation.

## Milestone 3 — Financial data and structured imports

- Implement financial data model.
- Migrate or adapt verified ledger logic.
- Implement accounts and transactions.
- Implement CSV and Excel ingestion.
- Implement mapping profiles.
- Implement categorization.
- Implement duplicate detection.
- Implement transfers and reconciliation.
- Implement rollback.

## Milestone 4 — Document intelligence and learning

- Implement document registry.
- Implement Drive discovery.
- Implement processing queues.
- Implement review workflows.
- Implement persistent learning.
- Implement correction history.
- Implement source relationships.
- Implement cross-document reconciliation.
- Implement data quality tracking.

## Milestone 5 — Advanced document processing

- Implement PDF extraction.
- Implement supported Word extraction.
- Implement receipt OCR.
- Implement camera capture.
- Implement learned document templates.
- Implement local redaction workflows.
- Implement receipt line-item extraction.
- Validate supported document types.

## Milestone 6 — BI and reporting

- Implement financial explorer.
- Implement slicers.
- Implement cross-filtering.
- Implement drill-through.
- Implement pivot analysis.
- Implement saved reports.
- Implement curated analytical reports.
- Implement project and receipt analytics.

## Milestone 7 — Financial management

- Implement budgets.
- Implement recurring bills.
- Implement baseline and supplemental income.
- Implement payroll.
- Implement tax planning.
- Implement contribution monitoring.
- Implement savings.
- Implement debt strategies.
- Implement allocation comparisons.

## Milestone 8 — Forecasting and wealth

- Implement cash flow forecasting.
- Implement scenarios.
- Implement life event planning.
- Implement employment independence.
- Implement net worth.
- Implement investments.
- Implement retirement projections.
- Validate calculation parity.

## Milestone 9 — Financial intelligence

- Implement opportunity detection.
- Implement risk detection.
- Implement insight history.
- Implement financial briefings.
- Implement data completeness warnings.
- Implement actionable drill-through.
- Validate insight calculations.

## Milestone 10 — Experience, reliability and deployment

- Complete theme integration.
- Complete mobile optimization.
- Complete desktop analytical experience.
- Complete backup and recovery.
- Complete security validation.
- Complete performance testing.
- Complete end-to-end testing.
- Complete documentation.
- Prepare production deployment.
- Obtain owner authorization where required.
- Deliver functioning application for review.

Do not treat milestone completion as permission to omit later functionality.

If a feature is technically constrained, provide the best safe implementation within approved boundaries and document the limitation.

---

# 33. DOCUMENTATION REQUIREMENTS

Review and update the existing documentation structure.

Maintain a coherent set of current authoritative documents.

At minimum, provide:

- `README.md`
- `CLAUDE.md`
- `MASTER_PRODUCT_SPEC.md`
- `DEVELOPMENT_CHARTER.md`
- `ARCHITECTURE.md`
- `DATA_MODEL.md`
- `REQUIREMENTS_REGISTER.md`
- `DECISION_REGISTER.md`
- `RISK_REGISTER.md`
- `THREAT_MODEL.md`
- `SECURITY.md`
- `PRIVACY.md`
- `ROADMAP.md`
- `ACCEPTANCE_CRITERIA.md`
- `REUSE_INVENTORY.md`
- `DOCUMENT_PROCESSING.md`
- `FINANCIAL_CALCULATIONS.md`
- `GOOGLE_SETUP.md`
- `DEPLOYMENT.md`
- `USER_GUIDE.md`
- `BACKUP_AND_RECOVERY.md`
- `TEST_REPORT.md`
- `KNOWN_ISSUES.md`
- `CHANGELOG.md`
- `PROGRESS.md`
- `HANDOFF.md`

Consolidate overlapping documents where justified rather than maintaining redundant copies.

Archive superseded requirements and architecture decisions.

Explicitly document that this assignment supersedes the original desktop-only, offline-only architecture restrictions for the new web application.

Preserve the original financial objectives and verified calculation requirements.

Do not allow obsolete documentation to contradict the approved web architecture.

Document:

- Implementation decisions.
- Reused components.
- Financial calculation sources.
- Calculation effective dates.
- Supported document formats.
- Known extraction limitations.
- Authentication architecture.
- Data flows.
- Privacy boundaries.
- Google service dependencies.
- Setup instructions.
- Recovery procedures.
- Test results.
- Unresolved issues.

---

# 34. AUTOMATED SETUP

Provide an initialization process that minimizes manual owner setup.

Where supported, automate:

- Drive folder creation.
- Workbook creation.
- Tab creation.
- Header creation.
- Schema initialization.
- Configuration initialization.
- Default category creation.
- Default settings.
- Trigger setup.
- Backup folder setup.
- Synthetic demo initialization.

Do not require the owner to manually create dozens of spreadsheet tabs.

Provide clear instructions for unavoidable steps involving:

- Google account authorization.
- Apps Script deployment.
- Google authentication configuration.
- Approved email addresses.
- GitHub repository creation.
- GitHub Pages configuration.
- Production deployment.

The setup process must be idempotent.

Re-running initialization must not erase existing financial records or create duplicate infrastructure unnecessarily.

Never modify Family Hub resources.

---

# 35. TESTING REQUIREMENTS

Preserve and extend relevant existing tests.

Use synthetic financial documents and records.

## 35.1 Financial correctness

Test:

- Ledger balancing.
- Monetary precision.
- Transaction categorization.
- Transaction splits.
- Transfer handling.
- Refunds.
- Credit card payments.
- Duplicate prevention.
- Reconciliation.
- Income classification.
- Budget calculations.
- Cash flow forecasts.
- Savings projections.
- Debt strategies.
- Payroll calculations.
- Tax estimates.
- Contribution limits.
- Net worth.
- Retirement projections.
- Scenario comparisons.
- Employment independence.
- Insight calculations.

Compare migrated financial calculations against verified desktop results.

Investigate discrepancies rather than simply updating expected values to match new behavior.

## 35.2 Document processing

Test:

- Multiple CSV formats.
- Overlapping statements.
- Duplicate files.
- Excel files.
- Digital PDFs.
- Scanned PDFs.
- Supported Word documents.
- Receipt photographs.
- Unreadable documents.
- Unsupported formats.
- Incorrect extraction.
- Manual corrections.
- Learned mappings.
- Rule conflicts.
- Redaction failures.
- Partial processing failures.
- Reprocessing.
- Import reversal.
- Cross-document reconciliation.

## 35.3 Security

Test:

- Unauthorized backend requests.
- Unapproved email addresses.
- Expired or invalid identity information.
- Direct endpoint access.
- Request manipulation.
- Arbitrary file identifier substitution.
- Arbitrary spreadsheet identifier substitution.
- Role restrictions.
- Revoked access.
- Spreadsheet formula injection.
- Cross-site scripting.
- Sensitive logging.
- Unauthorized network requests.
- Public repository data leakage.
- Service-worker cache leakage.
- Application isolation.

## 35.4 Reliability

Test:

- Interrupted imports.
- Duplicate requests.
- Concurrent edits.
- Revision conflicts.
- Google service failures.
- Quota-related failures.
- Partial commits.
- Backup creation.
- Backup restoration.
- Schema migration.
- Application refresh.
- Session expiration.
- Recovery after browser interruption.

## 35.5 User experience

Test representative:

- Android phone layouts.
- Small mobile screens.
- Tablet layouts.
- Laptop layouts.
- Desktop layouts.
- Light themes.
- Dark themes.
- Keyboard navigation.
- Receipt capture.
- Document review.
- Transaction editing.
- Analytical filtering.
- Scenario comparison.

Capture actual application screenshots using synthetic data.

Visually inspect the screenshots rather than relying exclusively on automated test success.

Correct obvious usability and design issues before handoff.

---

# 36. ACCEPTANCE CRITERIA

The assignment is complete only when the following criteria are satisfied or explicitly documented as blocked by an unavoidable external authorization requirement.

## Infrastructure

- Independent web application exists.
- Public source repository contains no private financial information.
- GitHub Pages deployment is functional or ready for required owner authorization.
- Dedicated Google Drive folder exists or can be created through initialization.
- Dedicated workbooks exist or can be created through initialization.
- Dedicated Apps Script exists.
- Family Hub remains unchanged.
- No dedicated computer is required for normal operation.

## Authentication and privacy

- Authorized Google accounts can access protected functionality.
- Unauthorized accounts cannot retrieve or modify financial information.
- The allowlist is server-side.
- Direct backend access is protected.
- Private Drive and Sheets resources are not publicly shared.
- No unapproved external service connections occur.
- Sensitive information is not included in public assets, logs or persistent caches.
- Redaction workflows fail safely.

## Document intelligence

- Supported financial documents can be discovered and processed.
- CSV and Excel imports function reliably.
- Supported PDF and receipt extraction workflows function.
- Uncertain extraction enters review.
- Corrections can be persisted and reused.
- Reprocessing preserves confirmed corrections.
- Duplicate documents and transactions are detected.
- Related documents enrich existing financial records without double counting.
- Imports can be reversed.
- Source traceability is available.

## Financial management

- Accounts and transactions function.
- Financial calculations preserve verified behavior.
- Baseline and supplemental income are distinguishable.
- Budgets and recurring obligations function.
- Payroll and tax planning function.
- Contribution monitoring functions.
- Savings and debt strategies function.
- Cash flow forecasts function.
- Scenario comparisons function.
- Employment independence analysis functions.
- Wealth and retirement capabilities function.

## Analytics and intelligence

- Interactive analytical slicers function.
- Cross-filtering functions.
- Drill-through functions.
- Pivot-style analysis functions.
- Saved views function.
- Financial measures are consistent.
- Data completeness is visible.
- Financial insights are explainable.
- Monthly briefings use actual validated data.
- Financial conclusions link to supporting evidence.

## User experience

- The application is responsive.
- Common mobile workflows are efficient.
- Desktop analytical workflows are usable.
- Existing owner-approved themes and artwork are leveraged where available.
- Light and dark modes function.
- The interface is visually cohesive.
- Financial information remains readable across themes.
- Navigation is not unnecessarily complex.

## Reliability

- Automated tests pass or remaining failures are explicitly explained.
- Financial regression tests pass.
- Security tests pass.
- Backup and restore are verified.
- Partial imports recover safely.
- Concurrent edits do not silently overwrite records.
- Google service limitations are documented.
- Documentation reflects actual implementation.

## Cost

- No paid API is required.
- No subscription is required.
- No additional hosting provider is required.
- No additional database provider is required.
- Normal household operation is designed to remain within available free service allowances.

Do not guarantee permanent free service availability. Document current dependencies and relevant quota constraints.

---

# 37. FINAL HANDOFF

Provide a concise but complete implementation report.

Include:

1. Application overview.
2. Actual implemented functionality.
3. Architecture summary.
4. Reused components and source projects.
5. Existing themes and artwork incorporated.
6. Financial calculation parity results.
7. Document processing capabilities.
8. Supported formats and limitations.
9. Authentication and authorization verification.
10. Google infrastructure setup status.
11. Security test results.
12. Network isolation verification.
13. Financial test results.
14. Mobile and desktop screenshots.
15. Backup and restore verification.
16. Performance observations.
17. Remaining owner actions.
18. Known issues.
19. Unimplemented or partially implemented requirements.
20. Deployment and launch instructions.

Distinguish clearly between:

- Implemented and verified.
- Implemented but awaiting production authorization.
- Partially implemented.
- Blocked.
- Not implemented.

Do not describe planned functionality as completed functionality.

---

# 38. STANDING DEVELOPMENT RULES

Throughout implementation:

- Prioritize practical household usefulness over enterprise complexity.
- Preserve financial correctness.
- Protect personal financial information.
- Reuse verified existing functionality.
- Maintain independent applications.
- Keep recurring operating costs at zero.
- Avoid external services.
- Avoid unnecessary dependencies.
- Keep the interface approachable.
- Automate repetitive administrative work.
- Make financial intelligence explainable.
- Preserve manual corrections.
- Never silently discard data.
- Never silently substitute unknown values with zero.
- Never perform automated financial transactions.
- Never use real financial records for development testing.
- Never expose private data in the public repository.
- Never modify Family Hub or other existing applications.
- Never destroy the existing desktop application.
- Document material assumptions and limitations.
- Deliver a working product, not merely a proposed architecture.

---

# 39. FINAL PRODUCT VISION

Personal Wealth Studio should become the household's private financial intelligence environment.

The intended experience is:

The owner places redacted financial documents into a private Google Drive folder or captures them directly through the application.

The application discovers and processes those documents, learns from corrections, organizes financial records, reconciles related information and identifies exceptions requiring attention.

The owner can access the application from any supported device, immediately understand the household's financial position, explore detailed spending patterns, compare financial decisions and determine progress toward financial independence.

The application should require progressively less administrative effort as it learns the household's financial patterns.

Its success is measured not by the number of features, dashboards or reports, but by how effectively it helps the household make informed financial decisions, reduce unnecessary spending, build wealth and reduce dependence on supplemental employment.

**Begin with the existing project audit and proceed through the complete implementation.**

---

# 40. ADDENDUM: SPENDING INTELLIGENCE AND ADOPTABILITY (29 DECEMBER 2026)

Added by a later owner assignment; summarized here. "Understand our spending. Spend
intentionally. Build financial health." Home centres on where the money goes, what is
changing and why it matters, with drill-through, optional intentions and health in
separate areas (no score). "Can we afford it?" is not prominent on Home. Six
destinations stay. Invented data only. Not published before owner review.
See SPENDING_INTELLIGENCE.md.

# 41. ADDENDUM: DATA INTEGRITY AND AUTOMATION (30 DECEMBER 2026)

Added by a later owner assignment. Uncertain records are asked about rather than
assumed; owner answers outrank built-in rules; no new destinations, services or Home
cards. See INTEGRITY_AUTOMATION.md. Not published before owner approval.
