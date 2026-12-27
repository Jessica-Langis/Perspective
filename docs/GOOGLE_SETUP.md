# Google and GitHub setup (owner steps)

Use the project Google account. Nothing here touches Family Hub: create **new**
items only. Note that the new script can access all files in that account's Drive
(see THREAT_MODEL); use a separate account if you prefer.

1. **GitHub:** create an empty repository; push this folder (ask Claude to do the
   commit and push). Settings → Pages → Source: *GitHub Actions*.
2. **Google Cloud console:** create a new project → OAuth consent screen
   (External; add household addresses as test users) → Credentials → OAuth client
   ID, type *Web application*. Authorised JavaScript origin:
   `https://<your-github-name>.github.io` (add `http://localhost:5193` to test).
3. **script.google.com:** new project "Perspective". Paste `backend/Code.gs`.
   Project settings → show manifest, paste `backend/appsscript.json`.
4. Project settings → Script properties:
   `CLIENT_ID` = the client id; `USERS` = `address:owner,address:editor`.
5. In the editor run `setup` once and approve the permissions. It creates the
   Drive folder, workbooks, tabs and two schedules. Running it again changes
   nothing that exists.
6. Deploy → New deployment → Web app. Execute as **Me**; access **Anyone**
   (the app itself refuses everyone not on your list). Copy the `/exec` URL.
7. GitHub repository → Settings → Secrets and variables → Actions → **Variables**:
   `VITE_SCRIPT_URL` = the `/exec` URL, `VITE_GOOGLE_CLIENT_ID` = the client id.
   Run the workflow.

Keep the address list only in Script properties, never in the repository.

## Then check
An address not on the list is refused; yours works; a viewer cannot save; a second
device sees the change; "Check Drive Inbox" finds a dropped test file; "Back up
now" creates a file. Use invented data for these checks.

## Quotas
Apps Script has daily limits on run time, URL fetches and triggers, shared by all
scripts in the account. The 15-minute scan is the main regular use; lengthen it in
`setup` if Family Hub is affected. Free allowances can change.
