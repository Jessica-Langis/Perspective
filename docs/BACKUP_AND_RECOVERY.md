# Backup and recovery

- **Undo** (top of the screen, after a save): last 20 changes in the current session.
- **Drive backups:** daily when something changed, and "Back up now". Each holds a
  manifest (counts, checksum, schema). Owner: Settings → Drive backups → Preview,
  then type RESTORE. A safety backup is taken first.
- **Export:** Settings → Download export, optionally passphrase-encrypted
  (AES-256-GCM). Restore from a file shows what would change first. A forgotten
  passphrase cannot be recovered.
- Backups cover records, not the document files, which stay in Drive.
- Backups are never pruned; delete old ones by hand if space matters.
- Automated tests use invented data on simulated Google services. A live backup
  and restore has not been confirmed.
