# Deployment

`.github/workflows/deploy.yml` runs engine tests, web tests, the build and the
public-content check, then publishes `web/dist` to GitHub Pages on each push to
`main`. It has not been run yet. First-time steps: GOOGLE_SETUP.md.

Backend changes: paste the new `Code.gs`, then Deploy → Manage deployments → edit
→ New version (keeps the same URL).

Roll back the app by reverting the commit; roll back the backend by selecting an
earlier deployment version. Neither changes stored data.
