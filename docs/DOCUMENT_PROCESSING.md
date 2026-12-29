# Document processing

Add files under Documents → Inbox; **Import** on Money → Activity opens it. Past
imports and missing statement months are under Documents → History.

| Format | How | Limits |
|---|---|---|
| CSV, TXT | Column detection, saved mappings, preview | |
| XLSX | Built-in reader, then as CSV | First visible sheet only |
| PDF | PDF.js text; pages without text go to OCR | |
| JPG, PNG, WebP | Tesseract OCR (English) | Check every figure |
| DOCX | Text extraction | |
| Google Sheets / Docs in the Inbox | Exported by the backend | Not tried against real Google |
| XLS, DOC, HEIC, OFX/QFX | **Not supported** | Save as XLSX, DOCX, JPG or CSV |

Types recognised by keywords: bank and card statements, transaction exports,
paystubs, W-2, tax, receipts, loan, retirement, bills, insurance, medical.
Recognition is pattern-based and will miss unusual layouts; every extraction goes
to review before anything is recorded. Automatically recorded: paystubs,
statement checkpoints and debt terms, retirement values, receipts, bills. W-2 and
tax documents are filed for reference only.

Lifecycle: pending (found in Drive) → review → processed / matched / waiting;
duplicate, failed, unsupported, reversed.

**Not there:** field templates learned from corrections, learned document types,
processing cancellation, background reading (the 15-minute job only registers new
files), a duplicate-review screen (identical files are skipped).

**Redaction** finds card, account, routing, SSN and similar numbers plus your own
words. Images and PDF pages are repainted as a flat JPEG; if no text can be
found the upload is refused. It is pattern matching and can miss things: look at
the preview. Files you put in Drive yourself are stored as they are.
