# It's broken. What now?

Find what you see. Most fixes happen in Cloudflare: open **Workers & Pages**, then your Groundroot Worker.

If a message shows a **reference code**, copy it. It leads to one line in the logs and holds nothing private.

## The page doesn't open at all

1. Open your address followed by `/healthz`. It should say `"ok":true`.
2. If that works, reload the page, then try another browser.
3. If it doesn't, look at the latest build under **Deployments**. If it's red, read its last lines. They say what happened and what to do.
4. If an update came in today, go back a version: **Deployments**, then **Rollback** on the version before. Your data stays.
5. Check [Cloudflare's status page](https://www.cloudflarestatus.com/). If they have a problem, wait.

## "Groundroot is missing its encryption password"

The secret `ENCRYPTION_SECRET` is gone or too short. Under **Settings, Variables and Secrets**, add it again with the value from your password manager. **Use the old value.** With a new one, saved keys and old backups can't be opened.

## "A saved key or backup can't be opened with the current encryption password"

Someone changed `ENCRYPTION_SECRET`. Put the old value back.

## The setup code doesn't work

- **"This Groundroot is already set up":** someone already made the first account. If it wasn't you or a colleague, delete the install and start again with a new setup code.
- **"That setup code isn't right":** look it up in your password manager. If you lost it, replace the secret `SETUP_CODE` under **Settings, Variables and Secrets**.
- **"There were too many tries":** wait 15 minutes.

## I can't sign in

- After ten wrong passwords, the account is locked for up to 15 minutes. Wait, then try again. This also happens when someone else is guessing.
- Forgot your password: ask an owner for a reset link. The app doesn't send email yet.
- You're the only owner and forgot it: there's no way back in yet. A restored backup has the same password, so it doesn't help. Avoid this: **make a second owner early**, and keep your password in a password manager.

## An update failed

The build is red. Read its last lines:

| It says | It means |
| --- | --- |
| "nothing changed" | It stopped before touching anything. Fix what it names, then retry the build |
| "The previous version keeps running" | A database change or the deploy failed. People can keep working |
| "The previous version is back and healthy" | The new version went live, was unhealthy, and was taken back |
| "Putting the previous version back failed too" | Do it by hand: **Deployments**, then **Rollback** |
| "we couldn't confirm that it's healthy" | Open the app and look. If it's down, roll back by hand |

A retry is safe. Database changes that already ran don't run twice.

## No update has arrived in months

Open your GitHub copy, then **Actions, Update Groundroot, Run workflow**. If it's red, open it and read the message. GitHub pauses scheduled jobs in quiet repos, and there may simply be no new version.

## A backup is missing or failed

Open **Settings** as an owner and start one by hand. If it fails again, check that R2 is still turned on and paid for in Cloudflare.

## Numbers look wrong

Everything you see in this version is the sample company, and it's made up.

## Someone got in who shouldn't have

1. Remove them under **People**. That ends their sessions.
2. Change your own password and choose **Sign out everywhere**.
3. Read the activity log and download it.
4. If they had your Cloudflare or GitHub account, change those passwords first.
5. If you think the app itself let them in, [report it privately](../SECURITY.md).

## Still stuck

Ask in [Discussions](https://github.com/sneurgaonkar/groundroot/discussions). Say what you did, what you saw, your version and the reference code. Never paste customer data, names, emails or keys.

---

## For the maintainer

- **Staging or production says "Not set up yet".** Under **Settings, Environments** in GitHub, create `staging` (branch `dev` only) and `production` (branch `main` only). Give each its own `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SETUP_CODE` and `ENCRYPTION_SECRET`. The token needs Workers Scripts, D1, Queues and R2, all Edit, and Account Settings, Read. The last two secrets are sent to Cloudflare only when the Worker doesn't have them. Changing them in GitHub later changes nothing.
- **"Version ... is already out".** Raise the version in `package.json`, `package-lock.json` and `CHANGELOG.md`. A tag never moves.
- **Production rolled back.** No tag was made. Take the change out of `main` by pull request, so that `main` matches what runs.
- **A release has a bad migration.** Don't edit it. Ship a new version with a new migration.
- **Check a live install from outside:** `node scripts/smoke.mjs https://the-address`.
