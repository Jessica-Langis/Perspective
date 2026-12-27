# Known issues

- Not yet run against real Google or GitHub.
- Before 2027, the tax screens report 2027 and show the sample household's tax
  balance as unknown.
- Retirement projection takes about 3 seconds and re-runs after changes.
- Each change recalculates everything (about 0.2 s at 5,000 entries, 1.3 s at 20,000 on this computer; slower on phones).
- Extracted text is not kept: reviewing a document again needs the file (from Drive or re-added).
- The file picker offers .xls, .doc and .heic, which are then reported unsupported.
- Old backups are not pruned.
- Sign-in attempt limits are shared by everyone, so junk requests can delay sign-in.
- See ACCEPTANCE_CRITERIA for missing requirements.
