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

## Something didn't run

Open **Settings**, then **Runs** (owners only). It lists each sync, each page's own work, each automation and the morning message, with the reason if one failed. **Show only what went wrong** hides the rest. If it says that no scheduled work has finished for a while, open your Worker in Cloudflare, then **Settings, Triggers**, and check that the Cron Trigger is there. The next upgrade puts it back too.

## The setup code doesn't work

- **"This Groundroot is already set up":** someone already made the first account. If it wasn't you or a colleague, delete the install and start again with a new setup code.
- **"That setup code isn't right":** look it up in your password manager. If you lost it, replace the secret `SETUP_CODE` under **Settings, Variables and Secrets**.
- **"There were too many tries":** wait 15 minutes.

## I can't sign in

- After ten wrong passwords, the account is locked for up to 15 minutes. Wait, then try again. This also happens when someone else is guessing.
- Forgot your password: ask an owner for a reset link. The app doesn't send email yet.
- "This sign-in took too long": you have 10 minutes for the code after your password. Sign in again.
- The code is refused: each one works once, so wait for the next. If they all fail, turn on automatic time on your phone. After ten wrong codes, wait 15 minutes. After thirty in one day, wait until tomorrow or ask an owner for a reset link.
- You're the only owner and forgot your password: there's no way back in yet. A restored backup has the same password, so it doesn't help. Avoid this: **make a second owner early**, and keep your password in a password manager.

## I lost my phone

Try these in order:

1. **Use a backup code.** On the code page, choose **Use a backup code**. Then open **Settings, Two-step sign-in** and choose **Use a new phone**.
2. **Ask another owner.** They open **Settings**, then **People**, and choose **Reset two-step sign-in** next to your name. You're signed out everywhere, and your password alone lets you in again. Every owner sees a note about it for a week. If you're an owner or editor, you set it up again right away.
3. **You're the only owner, and the codes are gone too.** Groundroot itself has no way back, on purpose: a way around the second step would also be open to a thief. But whoever can sign in to your Cloudflare account can turn it off for one person. You still need your password.

For the third way, open **Storage & databases, D1** in Cloudflare, choose the database named after your Worker, and open its **Console**. Don't choose the one with `-search` in its name. If there are two others, open your Worker, then **Bindings**, to see which one is `DB`. Replace the address in all four lines with your own, in small letters, and run them:

```sql
DELETE FROM two_factor WHERE user_id IN (SELECT id FROM user WHERE email = 'you@company.example');
UPDATE user SET two_factor_enabled = 0 WHERE email = 'you@company.example';
DELETE FROM session WHERE user_id IN (SELECT id FROM user WHERE email = 'you@company.example');
INSERT INTO audit_events (id, happened_at, action, target_kind, target_id, result) SELECT lower(hex(randomblob(16))), CAST(unixepoch('subsec') * 1000 AS INTEGER), 'two_step.reset', 'person', id, 'ok' FROM user WHERE email = 'you@company.example';
```

The last line writes it in the activity log. Sign in with your password, set up two-step sign-in on your new phone, and save the new backup codes.

A restored backup doesn't help here: it holds the same two-step sign-in.

## "Your two-step sign-in can't be read"

Someone changed `ENCRYPTION_SECRET`, which also locks the keys behind the codes. Nobody with two-step sign-in can get in, and that is safer than letting them in without it. Put the old value back, and everyone's codes work again.

If the old value is gone, one owner uses the four lines [above](#i-lost-my-phone) for themselves, then resets the others under **People**. Tools have to be connected again too.

## An update failed

Home shows an alert, and so does Slack or Teams if it is connected. The build in Cloudflare is red. Read its last lines:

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

## An export stopped, or can't be downloaded

- **"Stopped partway":** open **Settings, Your data** and make a new one. Nothing was changed.
- **"That export isn't there any more":** each is kept for one day, and it's deleted when someone is forgotten. Make a new one.
- **It never becomes ready:** a stopped one shows as such after an hour at most. Then make a new one.

## Forgetting someone stopped partway

Press **Forget this person** again with the same details. It carries on, and nothing happens twice. They are kept out of syncs and uploads from the first try on.

If they turn up again later, a tool has a new record with another email, or a new deal has their name. Look them up again, by email and by name.

## Deleting everything doesn't finish

Setup says that this Groundroot is still being deleted. It takes a few minutes, and up to half an hour if a step failed, because it starts again by itself. If it still says so after an hour, open your Worker in Cloudflare and look at **Workflows**.

## Pages are slow

An owner opens **Settings**, then **Health**, and looks at **Where your data is**.

- **The answer took long** (60 ms or more, and it stays like that when you reload): the app runs far from its database. Run the install line or the last build again. It looks where the database is and puts the app beside it. If someone set `placement` in `wrangler.jsonc`, that one stays, so check that first.
- **You are far from there:** only you, or your whole team? If it's the whole team, think about moving the data.

## Move the data to another region

A database can't change its region. So you make new ones in the right region and restore a backup there. **This hasn't been rehearsed on a live account yet.** Your old databases stay as they are until you delete them, so you can go back at any point.

If this Groundroot is new and holds nothing you want to keep, leave out steps 1, 2 and 6, and set it up again.

1. Tell everyone to stop working in Groundroot for now. What is added after step 2 isn't in the new one.
2. Open **Settings**, press **Back up now**, and download the backup when it's done. Have your `ENCRYPTION_SECRET` and `SETUP_CODE` ready.
3. In a terminal, in the folder with the code (`.groundroot/app` in your home folder, or your copy from GitHub), make two databases. Use the code of your region: `wnam` and `enam` for North America west and east, `weur` and `eeur` for Western and Eastern Europe, `apac` for Asia, `oc` for Australia and New Zealand. If your Worker has another name, use that in place of `groundroot`.

   ```sh
   npx wrangler login
   npx wrangler d1 create groundroot-db-moved --location=weur --update-config=false
   npx wrangler d1 create groundroot-search-moved --location=weur --update-config=false
   ```

4. Each command prints a `database_id`. In `wrangler.jsonc`, at the top and not under `staging`, put the two IDs at `DB` and `SEARCH`. Keep a note of the old ones.
5. Run `npm run deploy`. With the Deploy button, commit the change on GitHub instead, and Cloudflare runs it. The log says in which region your data is now. The app opens as a new, empty one.
6. Open it and [restore the backup](restore.md#restore-a-backup-into-a-new-install). Read there what doesn't come back by itself, such as automations, connected AI assistants and their keys.
7. Look around for a few days. Then delete the two old databases in Cloudflare, under **D1**. Check the IDs first. Cloudflare can bring a deleted one back for 7 days. From then on, never go back to a version from before the move: it looks for the old ones.

To go back before step 7, put the old IDs back and deploy again. With the install line, later upgrades stay with the databases that the running version uses, so there is nothing to keep in `wrangler.jsonc`.

## I want to stop using Groundroot

1. Make an export under **Settings, Your data** and download it, if you want a copy.
2. On the same page, choose **Delete everything**. The last page names the tools whose key still works. [Delete each key](connect.md#disconnect-and-delete) where you made it.
3. In Cloudflare, open **Workers & Pages**, choose your Worker, then **Settings**, and delete it.
4. Under **D1**, delete both databases. One has your Worker's name, and the other has `-search` in its name. If the data was ever moved to another region, there are up to four. Cloudflare can bring them back for 7 days.
5. Under **R2**, delete the bucket that ends in `-files`. Under **Queues**, delete the two that end in `-jobs` and `-jobs-failed`.
6. Delete your copy on GitHub, and the values you saved in your password manager.

If you only do steps 3 to 6, your tools don't know that you left. Remove Groundroot there too.

## Numbers look wrong

Everything you see in this version is the sample company, and it's made up.

## Someone got in who shouldn't have

1. Remove them under **People**. That ends their sessions. If it's a colleague's account or laptop, choose **Sign out** next to their name instead, then **Reset password**.
2. Change your own password and choose **Sign out everywhere**, under **Signed-in devices** in Settings. It also shows when each device signed in. If they may have your phone or your backup codes, also choose **Use a new phone** under **Two-step sign-in**: the old codes then stop working.
3. Read the activity log and download it.
4. If they had your Cloudflare or GitHub account, change those passwords first.
5. If you think the app itself let them in, [report it privately](../SECURITY.md).

## Still stuck

Ask in [Discussions](https://github.com/sneurgaonkar/groundroot/discussions). Say what you did, what you saw, your version and the reference code. Never paste customer data, names, emails or keys.

---

## For the maintainer

- **Staging says "Not set up yet".** Production is optional: without its keys, a merge to `main` makes the release and deploys nothing. With one key of the two, it stops. Under **Settings, Environments** in GitHub, create `staging` (branch `dev` only) and `production` (branch `main` only). Give each its own `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SETUP_CODE` (at least 12 characters) and `ENCRYPTION_SECRET` (at least 32). The deploy stops before it changes anything if one is shorter. The token needs Workers Scripts, D1, Queues and R2, all Edit, and Account Settings, Read. The last two secrets are sent to Cloudflare only when the Worker doesn't have them. Changing them in GitHub later changes nothing. For addresses of your own, add the variables `APP_DOMAIN` and `DOCS_DOMAIN` to the same environment, and give the token Workers Routes (Edit) and Zone (Read) for that domain.
- **"Version ... is already out".** Raise the version in `package.json`, `package-lock.json` and `CHANGELOG.md`. A tag never moves.
- **Production rolled back.** No tag was made. Take the change out of `main` by pull request, so that `main` matches what runs.
- **A release has a bad migration.** Don't edit it. Ship a new version with a new migration.
- **Check a live install from outside:** `node scripts/smoke.mjs https://the-address`.
