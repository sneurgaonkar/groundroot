# Your own AI assistant

Let Claude, ChatGPT or another assistant answer from your Groundroot: your numbers, reports, approved facts, customer quotes, companies and the weekly review. You sign in from your assistant and press **Allow**. It reads what you can read, and it can't change anything.

## Turn it on

It's off until an owner says yes, because what someone asks for goes to the company behind their assistant.

1. An owner opens **Settings, Your AI assistant** and presses **Turn on AI assistants**.
2. Anyone in the workspace opens the same page and copies the **Address**. It is your Groundroot's own address with `/mcp` at the end.
3. Follow the steps for your assistant below.

## Connect it

### Claude, on the web, the desktop or your phone

1. In Claude on the web or the desktop, open [Connectors](https://claude.ai/customize/connectors), press **Add** and then **Add custom connector**.
2. Paste the address. Keep the way to sign in that Claude found, which is **OAuth** or **Sign in now**. Press **Add**.
3. Press **Connect**. A page of your Groundroot opens.
4. Sign in if it asks you to. Check that it says **claude.ai**, then press **Allow**.

**On a Team or Enterprise plan,** an owner of your Claude organization adds the address once, under [Organization settings, Connectors](https://claude.ai/admin-settings/connectors). After that, each person presses **Connect** and signs in to Groundroot as themselves. So everyone gets answers for their own role. Don't choose "API key" there: everyone would read as one person.

### ChatGPT, on the web

1. Open [Plugins](https://chatgpt.com/plugins), press the plus button, then **Add custom MCP server**.
2. Type Groundroot as the name. Under **Connection**, paste the address. As the way to sign in, choose **OAuth**.
3. Read ChatGPT's warning, tick the box and press **Create as a plugin**.
4. A page of your Groundroot opens. Check that it says **chatgpt.com**, then press **Allow**.
5. In a new chat, type `@` and pick Groundroot.

OpenAI lists the Pro, Business, Enterprise and Edu plans for this. On Business, only an admin or owner can add it. Each person then signs in as themselves.

### Claude Code, Cursor and Codex, with a key

These run on your own computer and can't sign in to Groundroot yet. They take a key instead. Press **Make a key** on the page, and copy it right away: it's shown once. The page has the line or the file to paste for each of them.

### Test the connection

**Test the connection** asks your address the way an assistant does, and says what is wrong. It asks from your browser. Your assistant asks from its company's computers, so a pass doesn't prove that those get through. "Last used", next to the assistant, does.

## Which assistants work

**Tried by someone:** none yet. If you connect one, tell us in [Discussions](https://github.com/sneurgaonkar/groundroot/discussions), and we list it here.

**Should work, not tried yet.** We built this to what each maker says in its own help, checked on January 2, 2027:

| Assistant | How | The maker's help |
| --- | --- | --- |
| Claude, on the web, the desktop and the phone | Sign in | [Add a connector](https://claude.com/docs/connectors/custom/add-unlisted) |
| ChatGPT, on the web | Sign in | [Connect a custom server](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Claude Code | A key | [One command](https://code.claude.com/docs/en/mcp) |
| Cursor | A key | [A settings file](https://cursor.com/help/customization/mcp) |
| Codex | A key | [A settings file](https://developers.openai.com/codex/mcp) |
| Others | Sign in, if the program describes itself at a web address of its own (a "client ID metadata document"). Or a key, if it takes a request header | `Authorization`, with the word Bearer, a space, then your key |

## Ten questions to start with

1. "How many new leads did we get last week, and how does that compare with the week before?"
2. "Which channels did last month's qualified leads come from?"
3. "Read the pipeline report. What changed?"
4. "What came of the campaigns that are running now?"
5. "What do customers say about our price?"
6. "What have we approved about our security? Quote it word for word."
7. "What's the state of our deals with Acorn Clinics?" Use the name of one of your companies.
8. "What did our competitors change on their websites?"
9. "Summarize the newest weekly review in five lines for my manager."
10. "What should I know before today's meetings?" For owners and editors.

Ask for the source if it doesn't name one. Each answer that it gets has a link back to the page in Groundroot.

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

## Connected assistants

- **Your AI assistant** lists each one that you connected, with its real web address and when it was last used. Press **Disconnect** to end it. Owners see everyone's, and can end them.
- It has your role as it is right now. If an owner changes your role, the next question follows. If they remove you, it ends at once.
- It stays connected for a year at most, and ends by itself after 30 days without use.
- **All of them end** when you sign out everywhere, change your password or two-step sign-in, or when an owner signs you out. Restoring a backup ends everyone's.
- If someone copies the code that renews your assistant's access and both use it, the connection ends for both. Connect it again.

## Keys

A key is for an assistant that can't sign in.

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

## On your own domain

A Groundroot at `groundroot.example.com` has its address for assistants at `groundroot.example.com/mcp`. Nobody has to know more than that. Your domain has to be in the same Cloudflare account.

- **If you installed with the command,** run it again with the address at the end: `curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash -s -- --domain groundroot.example.com`. It remembers the address, and every upgrade connects it again.
- **If you installed with the Deploy button,** open your Worker in Cloudflare, then **Settings, Domains & Routes, Add, Custom domain**, and type the address. An update leaves it as it is, as long as you don't write any `routes` into `wrangler.jsonc`: then Cloudflare keeps only the ones in that file.

After an upgrade, press **Test the connection** once.

### Moving to another address

Each connection is for one address, so that access for one can't be used at another. After a move:

1. The old address keeps working, and so do the assistants that are connected there. The free `workers.dev` address always stays too. The command keeps your older addresses by itself. In Cloudflare, just don't delete the old one yet.
2. Ask everyone to open **Your AI assistant** at the new address and connect their assistant again. On a Claude Team or Enterprise plan, an owner there adds the new address first.
3. When "Last used" of the old connections stands still, end them. Then remove the old address: run `curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash -s -- --only-this-address`, or delete it under **Domains & Routes**.

### What to allow in Cloudflare

On your own domain, Cloudflare may take an assistant for a bot and stop it. The `workers.dev` address doesn't have that.

- **Bot Fight Mode** has no exceptions for an address. Either turn it off, under **Security, Settings**, or add an IP Access rule that allows the addresses of your assistant's company.
- **Super Bot Fight Mode, or rules of your own:** add a custom rule that skips them for these paths: `/mcp`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/api/assistant/token` and `/api/assistant/revoke`.
- **Cloudflare Access** in front of Groundroot stops every assistant, unless you let those same paths through. They have protection of their own.
- The addresses that they ask from: [Anthropic's](https://platform.claude.com/docs/en/api/ip-addresses) and [OpenAI's](https://developers.openai.com/api/docs/guides/ip-addresses).

## When something doesn't work

| You see | What to do |
| --- | --- |
| The assistant can't reach the address | Press **Test the connection**. If it passes, look at [what to allow in Cloudflare](#what-to-allow-in-cloudflare) |
| "An AI assistant wants to connect", and then that we couldn't check which program this is | The program doesn't describe itself in the way we can check. Use a key instead |
| "This program asked for access to another address" | In your assistant, remove Groundroot and add it again with the address from the page |
| The assistant says that access ran out or was ended | Press Connect in your assistant again |
| "That isn't a key that works here" | Copy the whole key again. It starts with `grk_` |
| "This key has ended" | Make a new one |
| "AI assistants are switched off" | Ask an owner to turn them on |
| "Owners and editors need two-step sign-in" | Open Groundroot in your browser and set it up |
| "There were too many tries" | Wait 15 minutes. An assistant can ask 300 times in that time |

## For developers

The address speaks the [Model Context Protocol](https://modelcontextprotocol.io) over HTTP: revision 2026-07-28, and also 2025-11-25 and 2025-06-18 for programs that open with `initialize`. It keeps no session and offers no stream, so only `POST` answers. A browser that opens it gets a page that says how to connect. Programs sign in as [the decision](decisions/0016-signing-in-an-assistant.md) says: `src/assistant/sign-in.ts` and `src/assistant/programs.ts`. `src/assistant/mcp.ts` holds the protocol, `src/assistant/tools.ts` the tools that go through Ask, `src/assistant/pages.ts` those that read a page as its screen does, and `src/assistant/keys.ts` the keys. The tools go through the lookups of Ask, so a rule that changes there changes here.

`src/assistant/review.ts` reads the weekly review from the `outputs` table: module `weekly-review`, status `approved`, newest week first. It fills the numbers into the summary from the packet that is saved beside it. A test there has the shape of a saved review: change both with `src/review/body.ts`.
