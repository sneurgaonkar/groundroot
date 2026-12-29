# 6. One deploy script, and updates without shared history

**Decided:** December 2026. **Costly to undo:** yes, once installs depend on it.

**One script.** `npm run deploy` does a first install, an upgrade, staging and production. The path a marketer depends on is the one we use every day.

**The databases change before the code.** The old code must work on the new database anyway, so a failed deploy leaves a working app. It also means that a rollback never has to touch data.

**No database IDs in the source repo.** `wrangler.jsonc` holds placeholders. Cloudflare's button fills in the real ones in each installer's copy. For staging and production, the script finds the databases by name and uses a temporary file.

**Updates replace files. They don't merge.** The Deploy button makes a copy with a new history, so Git has nothing to merge from. The Update job lays the files of a release over the copy and keeps the installer's settings and their own files. It warns when it replaces a file they changed.

**Workflow files stay as they are.** GitHub doesn't let a job's own key change them. That's why the workflow files hold almost nothing, and the logic is in `scripts/`, which does get updated.
