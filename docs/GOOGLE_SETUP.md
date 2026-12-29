# Google and GitHub setup (owner steps)

Use the project Google account. Nothing here touches Family Hub: create **new**
items only. Note that the new script can access all files in that account's Drive
(see THREAT_MODEL); use a separate account if you prefer.

1. **GitHub:** create an empty repository; push this folder (ask Claude to do the
   commit and push). On a free plan the repository must be public for Pages.
   Settings → Pages → Source: *GitHub Actions* (not *Deploy from a branch*).
2. **Google Cloud console:** create a new project → OAuth consent screen
   (External; add household addresses as test users) → Credentials → OAuth client
   ID, type *Web application*. Authorised JavaScript origin:
   `https://<your-github-name>.github.io`, with no path or trailing slash (add
   `http://localhost:5193` to test).
3. **script.google.com:** new project "Perspective". In `Code.gs` **delete the
   starter `function myFunction() {}` entirely**, then paste `backend/Code.gs`.
   Pasting inside its braces hides every function.
   Project settings → show manifest, paste `backend/appsscript.json`.
4. Project settings → Script properties:
   `CLIENT_ID` = the client id; `USERS` = `address:owner,address:editor`.
   Optional `SESSION_DAYS`: how long a sign-in lasts (30 if unset, 90 at most).
5. Save. The function menu must list `doGet` and `setup`. Run `setup` once and approve the permissions. It creates the
   Drive folder, workbooks, tabs and two schedules. Running it again changes
   nothing that exists.
6. Deploy → New deployment → Web app. Execute as **Me**; access **Anyone**
   (the app itself refuses everyone not on your list). Copy the `/exec` URL.
7. GitHub repository → Settings → Secrets and variables → Actions → **Variables**:
   `VITE_SCRIPT_URL` = the `/exec` URL, `VITE_GOOGLE_CLIENT_ID` = the client id.
   Run the workflow.

Keep the address list only in Script properties, never in the repository.

## Adding a household member
1. Google Cloud console → OAuth consent screen → Test users: add their address.
2. script.google.com → Perspective → Project settings → Script properties →
   `USERS`: add `,address:editor` (or `viewer`), then save.
3. Send them the app's address. They sign in with that Google account.

To remove someone, delete their entry from `USERS`. Never put addresses in the
repository.

## Changing the script later
Save, then Deploy → Manage deployments → pencil → Version: **New version**. The
address stays the same. Saving alone does not update the live app.

## If something fails
- *Script function not found: doGet* or the app says *Failed to fetch*: the
  deployed version lacks the code. Check step 3, then publish a new version.
- *Attempted to execute … but it was deleted*: pick the function again in the menu.

## Then check
An address not on the list is refused; yours works; a viewer cannot save; a second
device sees the change; "Check Drive Inbox" finds a dropped test file; "Back up
now" creates a file. Use invented data for these checks.

## Quotas
Apps Script has daily limits on run time, URL fetches and triggers, shared by all
scripts in the account. The 15-minute scan is the main regular use; lengthen it in
`setup` if Family Hub is affected. Free allowances can change.
