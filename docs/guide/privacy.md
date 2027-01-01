# Your data and the AI

Everything Groundroot stores is in your company's own Cloudflare account. The people who make Groundroot can't see it, and the app reports nothing to them.

**Groundroot is an alpha. Use it with the made-up sample company for now. It isn't ready for real customer data.**

## What you can do with it

- Tell a colleague where the data goes.
- Take a copy of it with you.
- Delete one person when they ask, or everything when you're done.

## What goes where

| What | Where it is or goes |
| --- | --- |
| Companies, contacts, deals, numbers, facts, drafts | Your Cloudflare account. Contacts' emails are encrypted |
| Call transcripts | The same. Deleted 180 days after the call, or after the days an owner sets |
| Chats in Ask | The same. Only the person who asked can open one. Deleted after 90 days without a question, unless an owner changes that |
| Weekly backups | The same, encrypted. The newest eight are kept |
| What the AI reads | Cloudflare's AI, in your account |
| Slack or Microsoft Teams | Groundroot's own notes, if you connect it |
| Linkup, a web search company | Names of your company and competitors, if you let Groundroot look at what others say when it builds the Brain |
| OpenAI, Anthropic or Perplexity | Only the questions on your list in AI answers, if an owner switches it on |
| Your own AI assistant | What a person asks it for, if an owner allows assistants |
| Your BigQuery | A daily copy, if an owner turns it on |
| Private links | One approved review or summary, for 14 days |

**What the AI sees:** questions and the rows that answer them, calls, the files and pages you give it, and the facts and quotes for a draft. Customers' words can be in there. It doesn't get your contacts' emails or your keys. Cloudflare says it doesn't train AI models on this.

**What Groundroot can change:** it only reads your tools. An owner can turn on three exceptions: notes to Slack or Teams, close dates in HubSpot that someone approves, and the BigQuery copy.

## Do it

Only owners can do this. Open **Settings**, then **Your data**.

### Forget a person

1. Under **Forget a person**, type their email, their full name or both. Press **Look them up**.
2. Check what was found. Tick the records that are the same person.
3. Type the word forget and press **Forget this person**. It can't be undone.

### Take it with you

Press **Make an export**, then **Download the export**. Emails are readable in it, so keep it safe.

### Delete everything

Make an export first if you want a copy. Then type your company's name, your password and a code, and press **Delete everything**. Everyone is signed out at once.

## Good to know

- A forgotten person stays in older backups for about eight weeks, in Cloudflare's own undo for up to 30 days, and in downloaded files. Delete the person in your other tools too.
- A first name alone stays in texts.
- Anyone who can open your Cloudflare account can read nearly everything. An owner can also switch the AI off there.
- Groundroot isn't built for patient data. Privacy and call recording laws apply to your company. Ask your own lawyer.

## More

- [Your data on one page](../privacy-one-page.md)
- [What is stored, where, and who touches it](../privacy.md)
- [Your team, and who may do what](team.md)
- [Hear what customers say](voices.md)
