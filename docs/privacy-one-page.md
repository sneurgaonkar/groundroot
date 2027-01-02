# Your data on one page

For teams that want to try Groundroot. [All the details](privacy.md) are on their own page.

**Where is it?** In your company's own Cloudflare account. The people who make Groundroot can't see it, and the app reports nothing to them.

**What is stored?**

- From your CRM: companies, contacts and deals. Contacts' emails are encrypted.
- From your CRM, only if an owner turns it on: what was written in notes, meetings, calls, and emails that belong to a deal. It is deleted after as many days as transcripts.
- From Google: daily totals. Nothing about single visitors.
- From calendars that people share: title, time and guests of meetings with outsiders. Guests' emails only as fingerprints.
- From Slack channels that an owner picks, if you want: single sentences about your product or a buyer's question, for 90 days. Never direct messages. A notice in the channel comes first.
- From PostHog, if people can start your product by themselves: when they signed up and did each setup step. Names and emails only as fingerprints. Only if you turn it on: how often each event happened each day, without who did it.
- From Stripe or a file of another billing tool, if you want: what each customer pays and was billed. Never cards, bank details or addresses.
- From your calls, if you want: transcripts from Fireflies, Fathom, Zoom, Granola or files. They are deleted 180 days after the call, or after the days you set.
- What you add yourself: facts, documents, uploaded files, drafts, and what you ask under Ask. A chat there belongs to the person who asked, and an owner can't open it. It is deleted 90 days after its last question, or after the days you set.
- Questions your buyers ask, and what AI models answer to them, if an owner turns that on.
- The last text of public web pages you choose to watch, and what changed on them.
- Your team's names, emails and roles, and a log of who did what.
- Quotes from calls, if you add calls.
- A weekly backup, encrypted. The newest eight are kept.

**Who touches it?**

| Who | What they see |
| --- | --- |
| Your team | What their role allows: owner, editor or reader |
| Anyone who can open your Cloudflare account | Nearly everything. Keep that list short |
| Cloudflare | It runs the app, the storage and the AI. It says it doesn't train AI models on your text |
| The tools you connect | That Groundroot reads from them. Slack or Microsoft Teams gets only the notes, and Slack one notice in each channel that is read, and the email of a teammate who gets a note as a direct message. An AI company you connect gets only the questions on your list. No other company stands in between |
| Someone with a private link | One approved weekly review, or one approved leadership summary if an owner made the link, for 14 days. Customer names are hidden unless an owner decides otherwise |

**What does the AI get?** Your question and the few rows that answer it, which can include customers' words, and what was written in your CRM if you copy that. For the weekly review and the leadership summary, only numbers and the changes you logged. For a meeting brief, the company's deal and up to three quotes. For a draft: what you type, approved facts, and quotes marked safe to use. If you watch web pages, the lines that changed on them. Each night, new calls, if the people on them agreed. Never your contacts' emails, or keys. An owner can turn the AI off.

**Can we use our own AI assistant?** Only if an owner turns that on. The company behind it, such as Anthropic, then sees what your people ask it for. It can read what each person can read, and change nothing.

**Can Groundroot change my tools?** Not unless an owner allows it. It reads, and posts its own notes in one Slack or Teams channel that you pick. With a Slack app of your own, automations can also write to other channels and to teammates, never to guests or people of other companies. If you let it read channels, it posts one fixed notice in each, when you press the button. An owner can also let it change the close dates of deals in HubSpot. That needs a second key, a person approves each change, and you can undo it.

**Can our analysts use the data?** An owner can have it copied once a day to your company's own BigQuery, if you have one. It is off by default. Contacts with their emails, and quotes marked safe to use, go along only if the owner ticks them. Whoever can open that dataset at Google sees all of it, whatever their role is here.

**How do I delete something?** An owner opens **Settings, Your data**:

- **Take it with you:** everything in one file.
- **Forget a person:** their records, words and quotes go, and they stay out of later syncs.
- **Delete everything:** all accounts, records, files, backups and keys.

To delete what came from one tool, disconnect it under **Connections** and choose **Delete it**.

**What is left after that?** Backups for about eight weeks when you forget a person, Cloudflare's own undo for up to 30 days, files you downloaded, and what the tools hold themselves. If you copy to BigQuery, Google keeps old versions there for up to 9 days, and what your analysts copied stays until they delete it. Delete those there. The activity log stays, without names.

**Before you start:** your company decides what goes in, and privacy and call recording laws apply to you. No transcript comes in until an owner confirms that everyone on your calls agrees to it. Don't use Groundroot for patient data.

**Something looks wrong?** Report a security problem as [SECURITY.md](../SECURITY.md) says. For anything else, ask in GitHub Discussions, without customer data.
