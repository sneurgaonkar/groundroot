# What is stored, where, and who touches it

Groundroot runs in your own Cloudflare account. Its makers can't see your data, and the app sends them nothing: no usage numbers, no error reports.

**Right now, use it with the sample company only.** It isn't ready for real customer data.

## What is stored

| What | Where | How long |
| --- | --- | --- |
| Accounts: name, email, role. Passwords only as a one-way hash | Main database (D1) | Until an owner removes the person |
| Sign-ins that are still active. The browser and internet address are not saved | Main database | 7 days at most, or 24 hours without use |
| Workspace settings | Main database | Until you delete the install |
| Activity log: who did what and when, as codes and IDs. No names or typed text. Nobody can edit it | Main database | Until you delete the install |
| Errors: a code, a page and a count. Never the text of a message | Main database | 90 days after it last happened |
| The sample company, all made up | Main database | Until an owner removes it |
| Uploaded CSV files, encrypted. Columns you don't match are deleted as soon as the import is done. The matched ones stay, so that a sync can read them again | Your file storage (R2) | The newest import of each tool, until the next one or until you disconnect. One upload that was never imported can wait beside it, until the next upload |
| Weekly backups, encrypted | Your file storage (R2) | The newest eight are kept |
| App logs: time, page, result, duration and IDs | Cloudflare's logs in your account | A few days, set by Cloudflare |

To stop password guessing, tries are counted by a one-way fingerprint, not by a name or address. The activity log uses a fingerprint too.

Backups and saved keys are encrypted with your `ENCRYPTION_SECRET`. The rest of the database is protected by Cloudflare's own encryption, and anyone with access to your Cloudflare account can read it.

## Who touches it

| Company | What it sees |
| --- | --- |
| Cloudflare | Everything, because the app and its data run there |
| GitHub | Your copy of the code and its settings. No passwords, keys or company data |

Nobody else, in this version. A CSV file you upload goes straight to your own Cloudflare account and passes through no other company. Connecting tools and AI come later. Each of them will be added here first, with what it sees.

## Delete it

- **One person's account:** an owner removes them under People. Their ID stays in the activity log, without a name.
- **The sample company:** an owner removes it in Settings.
- **Everything:** in Cloudflare, delete the Worker, both databases, the storage bucket and the queues. Then delete your copy on GitHub. Cloudflare can bring back a deleted database for 7 days.

After something is deleted, it can still be in backups you downloaded, in older backups in your storage, and for up to 30 days in Cloudflare's undo.

## Your duties

Groundroot is a tool, and your company decides what goes in. Privacy and call recording laws apply to you, not to the makers of this app. It was planned for US companies. It isn't built for patient data. Ask your own lawyer.
