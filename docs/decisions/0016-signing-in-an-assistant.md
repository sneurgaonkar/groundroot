# 16. Signing in an AI assistant

**Decided:** January 2027. **Costly to undo:** yes. People connect their assistants to this address, and it is the door to all that the company knows.

**What it is for.** Until now, someone copied a key into their assistant. ChatGPT has no place for one, and in a Claude Team workspace one key serves everybody. With a sign-in, each person connects by pressing Allow on our page, and each gets answers for their own role.

**We follow the rules that assistants already follow.** That is OAuth 2.1, in the form that the Model Context Protocol asks for in its revision of July 28, 2026. We checked the help of Claude and of ChatGPT on January 1, 2027.

## We wrote it ourselves, on our own database

We compared two packages, both with the MIT license.

| | `@better-auth/oauth-provider` 1.7.32 | `@cloudflare/workers-oauth-provider` 1.5.0 | Our own code |
| --- | --- | --- | --- |
| Where it keeps things | Seven tables and one for signing keys, in D1 | A second store, KV | Three tables in D1 |
| A code works once | Yes | Not exactly. KV takes up to a minute to agree with itself, and the last renewal code stays good until the next is used | Exactly. The check and the change are one batch |
| Backup, restore, "Delete everything" | Covered by our code, with five tables we don't need | Not covered. KV isn't in them | Covered by our code |
| The role at every question | Needs our code | Needs our code, because it saves a copy when someone allows it | Read from the database each time |
| Signing keys | Needed, and kept encrypted | Not needed | Not needed |
| What it adds | About 675 KB and one more package. Much of it is for things we don't offer, and would have to keep closed | A binding and a compatibility setting | About 400 lines that we have to keep right |

**What speaks against our own code** is that sign-ins are easy to get wrong. So it offers one way in and nothing else, each attack that we know of has a test that tries it (`src/assistant/sign-in.test.ts`), and the outside security test should start here.

## What we chose, and why

- **Random codes, no signed tokens.** A signed token stays good until it runs out. Ours is looked up at each question, so removing someone counts at once. It also leaves us without a signing key that could leak.
- **A program is known by its own web address** (a Client ID Metadata Document). It describes itself there, and our page shows that address. So nobody can pass for claude.ai without running claude.ai.
- **Programs can't register here by themselves** (dynamic registration). The newest rules advise against it, and it lets anybody write rows into our database and choose their own name. Claude and ChatGPT don't need it. Cursor does, or an ID made by hand, so it stays with a key.
- **Return addresses are compared letter by letter.** Claude Code and Codex run on the person's computer and pick another port each time, so they don't fit. They stay with a key. The standard allows us to ignore the port for a program on one's own computer. That is a change to a security rule, so it waits for the maintainer.
- **The page that asks runs outside one of our protections.** `Cross-Origin-Opener-Policy` is off for `/assistant/allow` alone. With it on, an assistant that opens the page in a small window takes that window for closed. What is left is that the assistant can see that its window is open, and send it elsewhere. It can't read it or press anything.
- **A second use of a renewal code ends the connection**, also when a network that broke off was to blame. The person connects again. That costs a minute, and a thief loses everything.
- **No entry in a list of assistants' apps.** Every company has a Groundroot at an address of its own. The MCP Registry takes addresses with a part to fill in, but it would only send people to our guide, because the whole address differs. Claude's directory takes a pattern that every address must match, and only with a label that it gives out itself. ChatGPT asks for a template per customer. So [our page for assistants](../assistant.md) is the front door. Checked on January 2, 2027.
- **Not in a backup.** One that was ended since would work again.

**Look again when** Cursor, Claude Code or Codex can sign in under these rules, when the protocol gets a new revision, or after the outside security test.
