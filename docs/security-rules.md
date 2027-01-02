# Security rules

The rules the app is built to, in one place: what each limit, lifetime and key is, and why. [The security check](security-check.md) measures the app against these. [The threat model](threat-model.md) says what they are for. A check in CI compares the numbers here with the code.

## Ways in

There are eight, and no others. None has a default account or a default password.

| Way in | What it takes |
| --- | --- |
| Setup | `SETUP_CODE`, at least 12 characters, chosen by whoever installs. It works until the first account exists |
| Restore into an empty install | The same code, and a backup that opens with `ENCRYPTION_SECRET` |
| Sign in | Email and password. Then a code, for everyone who has two-step sign-in |
| Invite link | A random link from an owner. Works once, for 7 days |
| Reset link | A random link from another owner. Works once, for 24 hours. It sets a password and doesn't skip the code |
| Access of a connected assistant | The same as a personal key, for an hour, after the person pressed Allow on our page |
| Personal key, for an AI assistant | A key that a person made for themselves, in a header. It opens only `/mcp`, which only reads, and only after an owner turned assistants on. Off by default |
| Private link to a review | A random link from an owner or editor. It shows one approved review, for 14 days, and nothing else. It signs nobody in |
| Private link to a leadership summary | The same, from an owner only, for one approved summary. A link to a review can't open a summary, or the other way round |

**Owners and editors must have two-step sign-in.** Until it's set up, the server refuses them everything else. Readers choose for themselves, because they can't change anything. ASVS level 2 asks for it from everyone, so that point stays open in [the security check](security-check.md#still-open).

An owner makes a link and hands it over in person. The same goes for someone who lost their phone: the page tells the owner to make sure who is asking.

## Passwords

- 12 to 128 characters, of any kind. No rules about capitals or signs, and no forced change after some time.
- **Easy ones are refused:** repeats, runs on a keyboard, well-known passwords, and these words when little else is left: Groundroot, the person's name, their email, and the workspace's name. Swapped letters such as `@` for `a` count as the letter. The list is in `src/core/auth/passwords.ts`. It isn't a list of leaked passwords.
- Changing it takes the current one. An owner can't get around that with a reset link for themselves.

## Limits

A try is counted before it is checked, so that many sent at once can't get past.

| What | Limit | Counted for |
| --- | --- | --- |
| Wrong passwords at sign-in | 10 in 15 minutes | An email, known or not |
| Wrong passwords at sign-in | 50 in 15 minutes | An internet address, stored as a fingerprint |
| Wrong codes | 10 in 15 minutes, 30 a day | A person, after the right password |
| Wrong codes | 50 in 15 minutes | An internet address |
| Typing your password again | 10 in 15 minutes | A person |
| Setup code | 10 in 15 minutes, 100 in total | An address, and everyone |
| Opening private links | 30 in 15 minutes | An address |
| Opening a review or a leadership summary through a private link | 60 in 15 minutes, and 300, for each of the two | An address, and a link |
| Ask | 20 in 15 minutes and 100 a day, and 100 in 15 minutes | A person, and an address |
| Wrong keys, codes and access for assistants | 30 in 15 minutes | An address. Right keys don't count, because customers of one AI company share its addresses |
| Questions from an assistant | 300 in 15 minutes, and 1,000 | A key or a connected assistant, and an address |
| Opening our page for an assistant, and pressing Allow | 60 in 15 minutes, of which 30 may be for programs that we haven't seen in the last hour | A person |
| Renewing access | 30 in 15 minutes, and 1,000 | A connected assistant, and an address |
| Drafts by the AI, and outlines without it | 15, and 60, in 15 minutes | A person |
| Files saved in the library | 60 in 15 minutes | A person |
| Searching in Voices, and reading new calls | 200 in 15 minutes each | A person |
| Uploads, exports, backups, syncs, imports, reading a website | Mostly 5 to 40 in 15 minutes, set in each route | A person |
| Close dates changed in one approval | 100. Each approval counts for one hour | A batch |
| Times that an automation acts | 100 notes a day, or 10 a day if it asks, drafts or writes something down. 10 a day for one from before January 2027 | An automation |
| Routines: how often one runs, and what it costs | 24 times a day, and $0.50 a day unless someone sets $0.05 to $20. Inside the limit for all AI | A routine |
| Running a routine by hand, and describing an automation in words | 10 and 20 in 15 minutes | A person |
| Messages that automations send | 5 a day to a person, 10 to a channel, an hour apart | The person or channel |
| Making a meeting brief | 30 in 15 minutes, and 40 a day by itself | A person, and the workspace |
| Having a call written up | 30 in 15 minutes | A person |
| AI cost | $20 a month, unless changed, and a daily limit if set | The workspace |

**Someone who knows your email can lock you out of signing in** for up to 15 minutes at a time, by typing wrong passwords. Whoever is signed in already stays signed in. This is a known gap.

## Sessions

| Rule | Value | Why |
| --- | --- | --- |
| Longest life | 7 days | NIST suggests 24 hours at its second level. People open this app a few times a week, and each action that can't be undone asks for the password again |
| Without use | 24 hours | NIST suggests 1 hour. That would mean signing in at each visit. A shared computer needs "Sign out" |
| Second step after the password | 10 minutes | Long enough to fetch a phone |
| Setting up two-step sign-in | 15 minutes | The same |
| At the same time | No limit | Everyone sees their own sessions in Settings and can end each one. An owner can sign someone out everywhere |

- The browser holds a random value, and the server looks it up for each request. A changed role or an ended session counts at once.
- A new password, and turning two-step sign-in on or off, end all other sessions and give this one a new value. A copied cookie stops working.
- Ending one session takes the password. Signing out everywhere doesn't, so that someone who forgot it can still lock out a thief.

## Personal keys

| Rule | Value | Why |
| --- | --- | --- |
| Life | 90 days unless chosen otherwise, a year at most | An assistant that asks for a new key each week wouldn't be used |
| At the same time | 10 for each person | One for each assistant, so one can end alone |
| Making one | The password again | A key outlives the session that made it |
| Role | The person's role at each call | A changed role, or a removed person, counts at once |

- They start with `grk_`, so that programs that look for leaked secrets can recognize them. The page shows a key once. Only its fingerprint and last four characters are kept.
- Signing out everywhere, a new password, a reset link, a change to two-step sign-in, and an owner signing someone out all end that person's keys.
- Owners and editors without two-step sign-in can't use one.
- A cookie counts for nothing at `/mcp`, and a key counts for nothing anywhere else. A key in an address isn't read. A call from another website's page is refused, and no header allows one.
- A restored backup brings no keys back, because one that was ended since would work again. Cloudflare's undo does bring them back, so [Get your data back](restore.md) says to check.

## Assistants that someone signed in to

Instead of copying a key, a person can sign in from their assistant and press **Allow** on our page. Why it works this way is in [the decision](decisions/0016-signing-in-an-assistant.md).

| Rule | Value | Why |
| --- | --- | --- |
| The code from our page | 1 minute, once, and only together with a secret that the program made for it (PKCE with S256) | Whoever catches it on its way can't use it |
| Access | 1 hour, for reading only | The most that a thief of it gets |
| Renewal code | Once, 30 days without use | A second use means that two parties have it, so the connection ends for both |
| Longest life | 1 year, then the person presses Allow again | The same as for a key |
| At the same time | 20 for each person | One for each assistant |
| The password again | If the person signed in more than 10 minutes ago | Someone else could be at the screen |

- Only owners decide whether assistants work at all, and nothing is given while they are off.
- Our page shows the program's real web address, what it can read and where the answer goes. What the program calls itself is marked as such. It warns about a program that isn't in our guide, and about one on the person's own computer. A click in the first second doesn't count.
- The program has to describe itself at a public https address. Groundroot reads at most 5,000 characters there within 5 seconds, follows no redirect, and never opens an address inside a network. Only someone who is signed in can cause that.
- The return address has to be on the program's own list, letter for letter. If it isn't, nobody is sent anywhere, not even with a no.
- Access names one address. A Groundroot with two addresses has two of everything, and one doesn't open the other.
- Everything that ends a person's keys ends these too, at the next question. So does a restored backup, which brings none back.
- The start of each value says what it is: `grc_` for the code, `gra_` for access, `grr_` for a renewal code. Only fingerprints are kept.

## Who may do what

Every route names its roles in `src/core/contract.ts`. A route without a rule refuses everyone.

| | Owner | Editor | Reader |
| --- | --- | --- | --- |
| Numbers, Home, Ask, approved facts, the newest documents | Yes | Yes | Yes |
| Customer quotes | Yes | Yes | Only quotes marked safe to use, unless an owner opens calls to readers |
| What was written in the CRM, found with Ask | Yes, and turn each kind on or off | Yes | No, unless an owner opens calls to readers |
| Accounts: companies, deals, what happened | Yes | Yes | Yes, without contacts' names or the titles of meetings and calls |
| Meeting briefs | Yes | Yes | No |
| The write-up of a call | Yes | Yes | Only to read, and only if an owner opens calls to readers |
| Ticking off a promise from a call | Yes | Yes | No |
| Follow-ups | Everyone's, and can mark them, set the rules and say who is who in the CRM | Their own, and can mark them | Their own, without titles and contacts' names. They can't mark them |
| Activity by week: emails, calls, meetings, deals won | Their own, and the team's totals without names where at least four people had some | Their own | Their own |
| Reading new calls, marking a quote safe to use | Yes | Yes | No |
| The price calculator, if the workspace sells by use | Yes, and say whether customers may see it | Yes | Yes |
| Draft and retired facts, questions, older versions, changing the brain | Yes | Yes | No |
| Drafts of the weekly review, approving one, private links to it | Yes. Only an owner can show customer names in a link, or turn on Slack or Teams | Yes | No |
| Leadership summary: read, edit, approve, private links to it | Yes | No. For them the page doesn't exist | No. For them the page doesn't exist |
| Write | Yes, and change recipes | Yes | Only drafts marked ready, without the material behind them |
| Opening a ready draft in your own mail program, downloading a draft | Yes | Yes | No |
| Campaigns and their reports | Yes, and change them | Yes, and change them | Read, without the names of contacts |
| The library under Write | Yes, and approve, refuse, take out of use, change or delete any file | Yes, add files, and change or delete their own | Only approved files, to read and copy |
| Signals: watched pages and active companies | Yes, and change them | Yes, and change them | Active companies, the list of pages, and only the page changes that someone shared |
| Internal links: look for them, decide, download | Yes | Yes | Read the approved ones |
| AI answers: the questions, and deciding about a sentence | Yes, and switch each AI company on or off | Yes, and change them | Read |
| Transcripts, matching a call to its deal, uploading or deleting a call | Yes | Yes | No. Readers see that a call took place, and its words only if an owner opens calls to them |
| Confirming consent for calls, and how long they stay | Yes | No | No |
| Which tools are connected | Yes, and change them | Yes | No |
| Connecting an assistant, making their own keys, and ending both | Yes, and end anyone's | Yes | Yes |
| Turning assistants on or off for the workspace | Yes | No | No |
| Clean-up: approving changes, undo | Yes | Yes | No |
| Automations: making, changing, testing, switching, loading a file | Yes | Yes | No |
| Automations: describing one in words, making and changing routines, seeing what they wrote | Yes | Yes | No |
| Automations: running a routine once by hand, and seeing that result | Their own | Their own | No |
| Automations: seeing which ones write to you, and turning those off for yourself | Yes | Yes | Yes |
| Clean-up: letting Groundroot change close dates | Yes, with the password | No | No |
| Problems and waiting work on Home | Yes | Some | No |
| People, activity log, health, runs, backups, settings, the morning message, your data | Yes | No | No |

Whose follow-ups someone sees is decided by the CRM owner they are linked to: the one with the same email, or the one that an owner of the workspace picked. Being linked opens that name's list, so only an owner can do it, and it is in the activity log. Nobody can open a colleague's activity by week. An owner's own shows only for the name in the CRM with their own email, never for one they picked, or they could pick a colleague's. Ask and assistants can't read follow-ups or activity. The one exception is Ask: if an owner turns it on, it finds what was written in notes, meetings, calls, and emails that belong to a deal, and never says who in your team wrote it. An export leaves out who did an activity.

An assistant gets what its person's role gets in Ask, through the same code. Reports, campaigns, signals and meeting briefs it reads as their pages do, through the same door, so a page that is closed to a role or switched off is closed there too. Names of guests, what our AI wrote in a brief or a signal, and changes that nobody shared are left out. A weekly review comes out only once someone approved it, whatever the role.

A module can be closed to a role, and so can one page inside it, with `min_role` in its settings file. To that role the page doesn't exist: the menu, search, Ask and an assistant never name it, sources don't link to it, and its address answers like one that was never there. Closed today are Connections and Clean-up, which readers don't have, and the leadership summary, which only owners have. A private link to a review works only while every role may open the weekly review. The leadership summary is the one exception: it is closed to everyone but owners, and a private link from an owner is how it is shared. The whole export and the activity log are for owners only.

Nobody can change their own role. Another owner has to do it, and the last owner can't be removed. A new role counts from the person's next request, and for their assistants too.

Four things belong to one person, whatever the role: chats with Ask, saved answers, sessions and two-step sign-in. Asking for someone else's says "not found" or does nothing, and never says whether it exists.

## What scheduled work may touch

Each job that runs by itself has a name and a list of tables, in `src/ops/scheduler.ts` or in its module's `job.ts`. Each question is checked against the list before it goes to a database.

- A table that isn't on the list, or a question the check can't read for sure, stops the job. Nothing of that question runs. Health shows the job and a code: `job_table_refused` or `job_sql_unreadable`. The app's log names the table, never the question.
- A job without a list may touch nothing.
- A list says which tables, not whether a job may only read them. It covers the two databases, and not files or the AI.
- Long work that a job only starts, which is syncs, backups, making the weekly review, changes in other tools and deleting everything, runs by itself in a Cloudflare Workflow, with full access.

## What may come in

- Every body and address part passes the schema for its route in `src/core/contract.ts`. Unknown fields are dropped. A body may have 256 KB unless its route says otherwise.
- Things that belong together are checked together: a time zone must exist, a file must be of the kind its tool takes, an answer to a question must still fit the fact, and a change fails if someone else changed the same thing meanwhile.

| File | Accepted | Refused |
| --- | --- | --- |
| Records from a tool | A table as text (CSV). 90 MB, 100,000 rows, 1,000 columns | Workbooks, zips, PDFs and web pages, by their content |
| Calendar | A calendar file (.ics). 20 MB, 50,000 events | Anything else, by its content |
| Transcripts | `.txt`, `.vtt`, `.srt`, `.sbv`, `.docx`. 5 MB, 20,000 lines, 100 speakers. From a `.docx` only the text of its body is unpacked, 20 MB at most | Other files, by their content. Macros, pictures and links to outside parts are never opened |
| Brain import | `.md`, or a `.zip` of them. 10 MB unpacked, 2,000 files, 1 MB each | Other folders, tags, anchors and anything our own export doesn't write |
| Restore | Our own encrypted backup | Anything changed, cut or made with another key |

We don't scan for viruses, because no uploaded file is handed out again as it came. The export gives back only the text of its table. Text that starts like a formula gets a `'` in front in every table we export.

## Keys and encryption

One secret, `ENCRYPTION_SECRET`, lives only in Cloudflare's secret store. The person who installs makes it, and keeps a copy in a password manager. Each use gets its own key from it, so one can't stand in for another.

| Used for | Method |
| --- | --- |
| Making the keys | PBKDF2 with SHA-256, 100,000 rounds, then HKDF for each purpose |
| Saved keys of tools, contact emails, files, exports, backups, two-step setup | AES-256-GCM, a random start value each time, tied to its place |
| Asking Google for a token | RS256 (RSA with SHA-256), signed with the pasted key. Good for an hour, for reading only, and never saved |
| Two-step keys and backup codes | XChaCha20-Poly1305, from Better Auth |
| Sessions, signed answers, private links, personal keys, codes of assistants, addresses, forgotten people | HMAC with SHA-256 |
| Passwords | scrypt, N 16,384, r 16, p 1, with a random salt, from Better Auth |
| Codes from the phone | TOTP: HMAC with SHA-1, a 160-bit key, 6 digits. One is taken for up to 30 seconds before and after its own half minute |
| Backup codes | 10 of 50 bits each |
| Private links, personal keys, codes of assistants and session values | 256 random bits, or 32 random letters and digits |

Never use these keys for anything outside the app, and never use one secret for two environments.

**The secret can't be changed yet** without losing what it opened. With a new one, saved keys, uploads and old backups no longer open, and nobody with two-step sign-in gets in. If it leaks there is no good way out today. That is a decision still open.

## Where it connects to

| To | When | Who picks the address |
| --- | --- | --- |
| HubSpot: `api.hubapi.com` | Connecting, syncing, and reading activity every few hours if an owner picked it | Fixed in the code. Only the reads on a short list: `src/connectors/allowed.ts` |
| HubSpot: `api.hubapi.com` | Changing close dates, after a person approved each one | Fixed in the code, with a key of its own. Two addresses and one field: `src/cleanup/hubspot.ts` |
| Salesforce: the company's own address, such as `harborlane.my.salesforce.com` | Connecting, syncing, and reading activity every few hours if an owner picked it | The owner pastes it, because each company has its own. Only an address that ends in `.my.salesforce.com` passes, written exactly like that, without a port, a name or a password. An address that Salesforce answers with is never used. One post for the token, and reads on a short list: `src/connectors/allowed.ts` |
| Attio: `api.attio.com` | Connecting, syncing, and reading activity every few hours if an owner picked it | Fixed in the code. Lists of records are asked for with a POST, so what it holds is checked too: how many, from where on, the order, and one plain condition: `onlyAsksAttio` in `src/connectors/allowed.ts` |
| Pipedrive: one address per company, such as `harborlane.pipedrive.com` | Connecting, syncing, and reading activity every few hours if an owner picked it | A strict pattern: one part that the company picked and always the same end, without Pipedrive's own addresses. Only GET, only the paths in the list, and only the parts of a question that `onlyAsksPipedrive` in `src/connectors/allowed.ts` names. The token goes in a header and never in the address |
| Google: `oauth2.googleapis.com`, `analyticsadmin.googleapis.com`, `analyticsdata.googleapis.com`, `googleads.googleapis.com`, `www.googleapis.com` | Connecting and syncing, for Calendar too | The same. Addresses in the pasted key file are ignored |
| Google: `sheets.googleapis.com` | Connecting, and reading one tab each night, if an owner picked a Google Sheet in place of a file | Fixed in the code. An owner pastes the address of a sheet, and only its ID is used. Only the names of the tabs, and the cells of one named tab: `onlyOneTab` in `src/connectors/allowed.ts` |
| Fireflies: `api.fireflies.ai` | Connecting and syncing | The same. Only questions that read transcripts |
| Fathom: `api.fathom.ai` | Connecting and syncing | The same |
| Zoom: `zoom.us`, `api.zoom.us` | Connecting and syncing | Fixed in the code. One post for the token, the list of meetings, who was in one, and where its transcript lies. Never a recording, or a summary |
| Zoom: one of its own hosts, such as `us02web.zoom.us` | Fetching one transcript | Zoom names it in its answer. Only `/rec/meeting/transcript/download/` on `zoom.us` or one name before it passes, written exactly like that: `isZoomTranscript` in `src/connectors/allowed.ts`. If Zoom points on from there, nobody follows, and the call is left out and listed |
| Granola: `public-api.granola.ai` | Connecting and syncing | Fixed in the code. The list of notes, one note, and its transcript |
| OpenAI, Anthropic and Perplexity: `api.openai.com`, `api.anthropic.com`, `api.perplexity.ai` | Connecting, and once a month for each question after an owner switched it on. At most 40 questions a month to each | The same. Only the list of models, and one question of 300 letters with nothing beside it: `onlyAsks` in `src/connectors/allowed.ts` |
| Slack: `hooks.slack.com` | A note, and one when connecting | An owner pastes the end of it. Only `https://hooks.slack.com/services/` with Slack's form |
| Outlook: `outlook.office365.com`, `outlook.office.com`, `outlook.live.com` | Connecting and syncing | An owner pastes each link. Only the form of a published calendar's ICS link, only to read, with nothing after it. 12 MB. No redirect is followed |
| Microsoft Teams: `environment.api.powerplatform.com`, with the two parts in front that name your company's environment | A note, and one when connecting | An owner pastes it. Only the form that Teams' own workflows have, on the standard port, with its four signed parts and nothing else. Only a card of plain text and links: `src/connectors/teams/card.ts` |
| Slack: `slack.com` | Reading the channels an owner picked, and one fixed notice in each | Fixed in the code. Never a direct message |
| Slack: `slack.com`, for the notes of automations | A note to a person that someone picked for an automation | Fixed in the code, with the same token and rows of its own: `onlyNotes` in `src/connectors/allowed.ts`. It may look up one person by email, open a message to one person, and post plain text there. It can't read a message or post in a channel. Right before each note, the person has to be an active full member of this very Slack. Otherwise nothing is sent |
| PostHog: `us.posthog.com`, `eu.posthog.com` | Connecting, and reading signups every few hours, and daily totals of events if an owner turned them on | Fixed in the code. An owner picks the project and which of the two. Only one question that starts with SELECT, put together by our code |
| Stripe: `api.stripe.com` | Connecting and syncing | Fixed in the code. Only GET, on five lists and one price, and only with the parts of a question that we use: `onlyAsksStripe` in `src/connectors/allowed.ts`. Cards, payments, payouts and bank accounts aren't on the list |
| Google: `bigquery.googleapis.com` | Connecting, and reading up to three tables each night | Fixed in the code. An owner names the tables. Only named columns of one whole table, with a limit on the cost |
| Google: `bigquery.googleapis.com`, and `www.googleapis.com` for parts of an upload | The daily copy, after an owner turned it on, and right after someone is forgotten | Fixed in the code, with a key of its own. An owner names one dataset, and Groundroot makes it. Only making it, replacing or deleting tables on our list, and asking how far that is: `checkCopy` in `src/connectors/allowed.ts` |
| Cloudflare's AI, databases, files, queues | Ask, suggestions, everything | Fixed. Inside Cloudflare, without addresses or passwords |
| A public website | An owner or editor asks for facts from it, or an owner picks it for Search Console | **The person.** Only https, public names, no address numbers, and each redirect is checked again |
| A watched page | Once when an owner or editor adds it, then once a day, or when one of them presses "Check now" | **The person**, by the same rules. At most 20 pages. Its `robots.txt` is read first each time. A page that says no, there or by refusing us, is left alone until a person asks again. A redirect may not leave the website |
| The web address of an assistant | Someone who is signed in opens the page that asks whether to let it in. At most once an hour for each | **The program.** Only https, a public name, no address number, no redirect, no cookie. Nothing about the workspace is sent |

Nothing else goes out by itself. An assistant that a person connected asks for what it gets, and takes it to the company behind it. No page loads anything from another website.

## How careful we are with what

| Level | What | Rules |
| --- | --- | --- |
| Secret | Passwords, two-step keys, keys and webhook addresses of tools, private links, personal keys, codes of assistants, session values | Hashed or encrypted. Never in an answer after the first time, a log, an export or an address |
| Personal | Contacts, emails, calls, quotes, what was written in the CRM, uploads, accounts | Only to the roles above. Never in a log or an error. Emails of contacts, uploads, exports and backups are encrypted. "Forget a person" removes them |
| Company | Numbers, facts, documents, deals, settings | Only to people signed in. Never in a log |
| Record | Activity log, errors, job results | Codes and IDs only |

No answer of the API may be kept by a browser or a server in between. [Privacy](privacy.md) says how long each thing stays.

## What is written down

| Log | Holds | Where, how long, who |
| --- | --- | --- |
| Activity log | Who did what and when, also what was refused at sign-in | Main database, for good. Owners. Nobody can change or delete a row |
| App log | One line for each request: page, method, result, duration, reference code. One more for each refusal, with its reason and the person's ID | Cloudflare, a few days. Whoever can open the Cloudflare account |
| Errors | A code, a page and a count | Main database, 90 days. Owners |

Times are in UTC. A line can only hold codes, numbers and IDs, so nobody can write a false line into it.

## Heavy work

Syncs, exports, backups and deletions run in the background in small steps, one of each kind at a time. Each can stop and go on. A request has a limit for size, and each request that we send has one for time and size. Adding or checking watched pages is limited to 30 in 15 minutes per person. Opening Groundroot's own pages has no limit per person yet.
