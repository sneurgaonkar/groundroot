# Get your data back

There are two safety nets. Pick by what happened.

| What happened | Use |
| --- | --- |
| Something was deleted or changed by mistake in the last days | Cloudflare's undo |
| The whole install or Cloudflare account is gone | A downloaded backup, in a new install |
| A new version doesn't work, but the data is fine | Neither. [Go back a version](upgrade.md) |

## Download a backup now and then

Groundroot saves an encrypted copy of its main database in your own file storage every week. An owner can download it on the Settings page. **Keep a copy outside Cloudflare,** or it's lost together with the account. You also need your `ENCRYPTION_SECRET`. Without it, a backup can't be opened by anyone.

## Restore a backup into a new install

This works only on a new install, before its first account exists. It never overwrites an install that's in use.

1. [Install](install.md) Groundroot again. Type the **same** `ENCRYPTION_SECRET` as before. The setup code can be new.
2. Open the new address. Before creating an account, choose to restore a backup.
3. Type the setup code and choose the backup file.
4. Compare the row counts it shows with what you expect.
5. Sign in with your old account and your old two-step sign-in. The same phone and backup codes work, because their keys are in the backup. That too needs the same `ENCRYPTION_SECRET`. An owner or editor in a backup from before two-step sign-in existed sets it up now.

What was added after the backup was made is not in it. Data from connected tools can be synced again. Notes and edits made in Groundroot since then are gone.

[AI assistants](assistant.md) don't come back. Everyone who uses one connects it again, or makes a new key.

Some more things don't start again by themselves. Someone may have ended these after the backup was made: private links to a weekly review are gone, automations are off, and no call comes in until an owner confirms the consent again under **Voices**. The calls that were in the backup stay. The morning message in Slack is off too, because its links would lead to the old install. Turn it on again in Settings.

### People you had forgotten

A backup holds what was there on its day. If you [forgot someone](privacy.md#forget-a-person) after it was made, restoring it brings them back, and the list that kept them out doesn't know them yet. Groundroot can't tell who they are, because it never keeps a list of names. So:

1. After the restore, every owner sees a note on Health and under **Settings, Your data**, with the time of the backup.
2. Go through your own record of requests, such as the emails in which people asked you, and forget everyone who asked after that time once more. Do it before you sync a tool again.
3. Press **That's done**. The note goes away.

Keep that record of requests outside Groundroot, with the date and nothing more than you need. People who were forgotten **before** the backup was made stay forgotten: the list is in the backup.

## Use Cloudflare's undo

Cloudflare can put the main database back to any minute in the last 30 days on the paid plan, or 7 days on the free plan. **Everything saved since that minute is lost.** Nobody can do half of it. A key for an AI assistant, or a connected assistant, that was ended since then works again. So go through both under **Settings, Your AI assistant** afterward and end those once more.

This needs a terminal, so ask someone who is comfortable with one. In a folder with your copy of the code:

```sh
npm ci
npx wrangler login
npx wrangler d1 time-travel info DB --timestamp="2027-03-01T15:00:00Z"
npx wrangler d1 time-travel restore DB --timestamp="2027-03-01T15:00:00Z"
```

- The time is in UTC, not your own time zone.
- Every upgrade writes a restore point in its build log. Use it with `--bookmark=` in place of `--timestamp=`.
- The command prints how to undo the undo. Save that line.
- Download a backup first, so that you can compare.
- It also undoes everyone you forgot since that minute, and Groundroot can't notice that. Nobody sees a note. Forget them again, as described [above](#people-you-had-forgotten).
- After **Delete everything**, this brings the database back, but not the files and backups. Someone who can open your Cloudflare account can do it for 30 days.

## What hasn't been rehearsed yet

A full restore on a live Cloudflare account has not been timed or rehearsed. That happens before anyone uses Groundroot with real data.
