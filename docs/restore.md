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
5. Sign in with your old account and your old two-step sign-in. The same phone and backup codes work, because their keys are in the backup. That too needs the same `ENCRYPTION_SECRET`. An owner in a backup from before two-step sign-in existed sets it up now.

What was added after the backup was made is not in it. Data from connected tools can be synced again. Notes and edits made in Groundroot since then are gone.

## Use Cloudflare's undo

Cloudflare can put the main database back to any minute in the last 30 days on the paid plan, or 7 days on the free plan. **Everything saved since that minute is lost.** Nobody can do half of it.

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

## What hasn't been rehearsed yet

A full restore on a live Cloudflare account has not been timed or rehearsed. That happens before anyone uses Groundroot with real data.
