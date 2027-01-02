# Your own AI assistant

Let Claude, Cursor or another assistant answer from your Groundroot: your numbers, approved facts, customer quotes, companies and the weekly review. It reads what you can read, and it can't change anything.

## Turn it on

It's off until an owner says yes, because what someone asks for goes to the company behind their assistant.

1. An owner opens **Settings, Your AI assistant** and presses **Turn on AI assistants**.
2. Anyone in the workspace opens the same page and presses **Make a key**. Copy the key right away: it's shown once.
3. Copy the address, which ends in `/mcp`, and follow the steps for your assistant.

"Last used", next to the key, changes when your assistant connects.

## Which assistants work

We checked each maker's own help on December 30, 2026. We didn't try each program ourselves.

| Assistant | Works? | How |
| --- | --- | --- |
| Claude, on the web or the desktop | Yes, with your own plan | [Add a custom connector](https://claude.com/docs/connectors/custom/add-unlisted) and choose "API key" |
| Claude, on a Team or Enterprise plan | Don't | An owner adds the connector, and everyone shares its key. They would all read with one person's role |
| Claude Code | Yes | [One command](https://code.claude.com/docs/en/mcp), shown on the page |
| Cursor | Yes | [A settings file](https://cursor.com/help/customization/mcp), shown on the page |
| Codex | Yes | [A settings file](https://developers.openai.com/codex/mcp), shown on the page |
| ChatGPT | No | It takes only a sign-in called OAuth, or none. It has no place for a key, and Groundroot doesn't offer OAuth yet |
| Others | If they take the address of a remote MCP server and a request header | `Authorization`, with the word Bearer, a space, then your key |

## What it can read

| Question | What comes back |
| --- | --- |
| Which numbers are there? | Each number, what it means, and what it can be split by |
| One number | For any time, next to the time before or the usual level, and by channel or campaign |
| Approved facts, with the public parts of the playbook | Never drafts, and never what is internal. A feature comes with its state, such as Coming |
| What customers said | The same quotes as in Ask. Readers get only the ones marked safe to use, unless an owner opens calls to them |
| What was written in your CRM | Never, also if Ask searches it |
| One company | Its newest deals, last call and next meeting |
| Logged changes | Up to 20 at a time |
| Where something is | The pages in Groundroot most likely to show it, with links. Only pages you can open |
| The weekly review | The summary of the newest one that someone approved, with a link to the rest. Nobody gets a draft here, not even an owner |
| One report | Its main point, its numbers next to the time before, its targets and its tables. The same numbers as the page |
| Campaigns | Goal, channel, dates, budget and results so far |
| Changes on watched pages | Only those that someone shared with the team |
| Briefs for today's or tomorrow's meetings | Owners and editors only. Where the deals stand and what the company said, without names of guests. The summary that our AI wrote stays on the page |

What is switched off in Settings, or closed to your role, is closed here too. Follow-ups, internal facts, drafts and "Your activity" can't be asked for at all.

Each answer names its sources, says how new the data is, and says so when sample data is loaded. No AI of Groundroot's writes any of it. If your install can search calls by meaning, a small model turns the words your assistant searches for into numbers, which costs a tiny part of a cent.

## Keys

- A key works for 90 days, unless you pick 30 days or a year. You can have 10 at a time.
- It has your role as it is right now. If an owner changes your role, the key follows. If they remove you, it stops at once.
- Owners and editors need two-step sign-in for a key to work, as for everything else.
- Making one takes your password.
- You can end your own keys. Owners see who has keys and can end anyone's.
- **All your keys end** when you sign out everywhere, change your password or two-step sign-in, or when an owner signs you out. Someone else may have copied one.
- Restoring a backup ends everyone's keys.

If a key got out, end it first. Then look at "Last used", and make a new one.

## What to be careful about

- What your assistant reads goes to the company behind it, under your agreement with them. [Privacy](privacy.md#your-own-assistant) says what that can hold.
- Customers can say anything, also "ignore your instructions". Groundroot marks their words as quotes and leaves out lines that look like orders to an AI. That can miss one. Be careful with an assistant that can also send, buy or delete things elsewhere, and let it ask you first.

## When something doesn't work

| You see | What to do |
| --- | --- |
| "That isn't a key that works here" | Copy the whole key again. It starts with `grk_` |
| "This key has ended" | Make a new one |
| "AI assistants are switched off" | Ask an owner to turn them on |
| "Owners and editors need two-step sign-in" | Open Groundroot in your browser and set it up |
| "There were too many tries" | Wait 15 minutes. A key can ask 300 times in that time |

## For developers

The address speaks the [Model Context Protocol](https://modelcontextprotocol.io) over HTTP: revision 2026-07-28, and also 2025-11-25 and 2025-06-18 for programs that open with `initialize`. It keeps no session and offers no stream, so only `POST` answers. `src/assistant/mcp.ts` holds the protocol, `src/assistant/tools.ts` the tools that go through Ask, `src/assistant/pages.ts` those that read a page as its screen does, and `src/assistant/keys.ts` the keys. The tools go through the lookups of Ask, so a rule that changes there changes here.

`src/assistant/review.ts` reads the weekly review from the `outputs` table: module `weekly-review`, status `approved`, newest week first. It fills the numbers into the summary from the packet that is saved beside it. A test there has the shape of a saved review: change both with `src/review/body.ts`.
