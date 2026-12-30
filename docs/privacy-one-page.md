# Your data on one page

For teams that want to try Groundroot. [All the details](privacy.md) are on their own page.

**Where is it?** In your company's own Cloudflare account. The people who make Groundroot can't see it, and the app reports nothing to them.

**What is stored?**

- From your CRM: companies, contacts and deals. Contacts' emails are encrypted.
- From Google: daily totals. Nothing about single visitors.
- What you add yourself: facts, documents, uploaded files and saved answers.
- Your team's names, emails and roles, and a log of who did what.
- A weekly backup, encrypted. The newest eight are kept.

**Who touches it?**

| Who | What they see |
| --- | --- |
| Your team | What their role allows: owner, editor or reader |
| Anyone who can open your Cloudflare account | Nearly everything. Keep that list short |
| Cloudflare | It runs the app, the storage and the AI. It says it doesn't train AI models on your text |
| Corsair, only if you connect a tool with its sign-in button | Everything Groundroot reads from that tool. It may keep a copy. To avoid that, use a HubSpot key or upload files |
| The tool itself | That Groundroot reads from it. Slack also gets the notes you turn on |

**What does the AI get?** Your question and the few rows that answer it, which can include customers' words. Never your contacts' emails, or keys. An owner can turn the AI off.

**Can Groundroot change my tools?** No. It only reads, apart from its own notes in one Slack channel that you pick.

**How do I delete something?** An owner opens **Settings, Your data**:

- **Take it with you:** everything in one file.
- **Forget a person:** their records, words and quotes go, and they stay out of later syncs.
- **Delete everything:** all accounts, records, files, backups and keys.

To delete what came from one tool, disconnect it under **Connections** and choose **Delete it**.

**What is left after that?** Backups for about eight weeks when you forget a person, Cloudflare's own undo for up to 30 days, files you downloaded, and what the tools and Corsair hold themselves. Delete those there. The activity log stays, without names.

**Before you start:** your company decides what goes in, and privacy and call recording laws apply to you. Don't use Groundroot for patient data.

**Something looks wrong?** Report a security problem as [SECURITY.md](../SECURITY.md) says. For anything else, ask in GitHub Discussions, without customer data.
