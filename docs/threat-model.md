# Threat model

What could go wrong, what stops it today, and what's still missing. Update this page with every new source and every new way the app acts on the outside.

**Status: Phase 2.** The app holds accounts, settings and a made-up company, and it can connect to other tools. It has no AI yet. It isn't ready for real customer data.

## What we protect

1. Accounts and sessions. An owner's session opens everything.
2. `ENCRYPTION_SECRET`, which opens saved keys and backups.
3. Customer records and call transcripts, from Phase 2 on.
4. The code path to an install: GitHub, the release tags and the Update job.

## Threats

| Threat | What the code does now | What's missing |
| --- | --- | --- |
| A stranger finds the address | The first account needs the setup code, which stops working once a workspace exists. Everyone else needs a single-use invite. Sign-in and setup tries are limited, counted per address and in total. Before sign-in, only the sign-in screens and `/healthz` answer | Two-step sign-in for owners (Gate A) |
| Someone sees what their role shouldn't | Every route names its roles, and the server checks them. A route without a rule refuses everyone. Tests call each route as each role | An outside security test (Gate B) |
| Another website acts in a signed-in person's name | Every change must come from the app's own address. Session cookies are closed to scripts and other sites. Strict content rules, and no page may be framed | Nothing known |
| An owner is sent to a false sign-in page, or signs in for someone else's connection | Only an owner gets a sign-in address, and it must be https. A returning link only opens a connection that is already on the page. The server asks the platform whether the sign-in is done, and never believes the browser. A website or channel must be one the tool lists | We rely on the platform for the sign-in page itself |
| Someone listens in on the network | Plain http is sent on to https before any page opens, and browsers are told to keep using https | Nothing known |
| Harmful input | Every body and query passes a schema and has a size limit. Database queries never contain typed text. An error shows a code, never details | Nothing known |
| A harmful or damaged uploaded file | Only owners can upload, 20 times in 15 minutes. A file may have 90 MB, 100,000 rows and 1,000 columns, and is read in small pieces, so it can't fill the memory. Workbooks, zips, PDFs and web pages are refused by their content, not by their name. Every record passes a schema. Cells are kept as plain text: no formula runs, and no file is ever opened as a page or offered for download. Stored parts are encrypted. Lists of rejected rows and errors give a row and a column, never the value | A later export to a spreadsheet must stop cells that look like formulas from running |
| A stolen database copy or backup | Backups and saved keys are encrypted with AES-256-GCM. Passwords are hashed. A value moved to another row won't open. Invite links are stored only as hashes | Names and emails of accounts are readable in the database itself. Cloudflare encrypts its disks |
| A weak or lost encryption password | Shorter than 32 characters is refused. A deploy never replaces one that exists | No way yet to change it and encrypt everything again |
| Someone hides their tracks | The activity log is written together with each change, and the database refuses to change or delete its rows | Someone with full access to the Cloudflare account can remove the rule or the database |
| Customer text ends up in logs | The logger takes a short list of fields and drops the rest. A test plants a made-up name, email and transcript line, runs every route, and fails if one turns up in a log, an error or a job. Cloudflare's own request logs are off | AI logs and saved workflow steps join the test when they hold anything |
| A stolen connection key | Keys and settings are encrypted, each tied to its own row. They never go to the browser, a log or an error. The platform's key is sent only to the platform's own address, and a redirect is never followed. A HubSpot key can be limited to reading in HubSpot. Disconnecting ends the sign-in on the platform | A pasted HubSpot key can only be ended in HubSpot, and the platform's key only on its website. We say so, but can't do it for the owner |
| Groundroot changes something in a connected tool | One short list of read requests, checked right before each one leaves. A test tries every write that the platform offers for HubSpot, Google and Slack, and nothing is sent. The platform is told "read only" as well | The platform's sign-in pages ask for permission to edit, and we can't ask for less. The owner is told before signing in |
| A call or web page that gives the AI orders | Not possible yet, because there is no AI | Release 1 and 2: fixed lookups, fixed answer shape, a person approves |
| The connection platform is broken into | Groundroot uses its own space there, and each connection has a random name without a person or company in it. Notes from calls never pass through it. HubSpot can be connected with a key instead, and every tool but Slack with a file | It holds the sign-ins, and it may keep a copy of what we read. Whoever breaks into it could also edit in HubSpot, Google and Slack until the owner removes the permission there |
| A connected tool sends harmful or broken data | Every answer has a size and time limit and has to fit a schema. A record that doesn't fit is left out. Skipped records are named by ID, never by their content | Text from a tool can still be false or misleading |
| A note in Slack is misused | Only our own text, only to the channel an owner picked, checked right before it leaves. Special characters are made harmless, so a note can't mention or alert anyone. A decision note explains [the one exception](decisions/0007-posting-to-slack.md) | Everyone in that channel sees the notes. Slack's permission is far wider than what we use |
| Something other than a person approves a fact | Approving needs the ID of a signed-in owner or editor, checked again in the same step that saves it. One file of code can do it, and only the page's own routes reach it: a test reads all the code to prove that. Jobs, AI and files can only add drafts. "Approved" in an imported file counts for nothing until a person picks it on screen. Each approval is one row in the activity log | A person can still approve without reading |
| Groundroot is made to open a private address while it reads a website | Only https, the standard port and full public names: no IP address, no internal name, no password in the address, not its own address. Each redirect is checked the same way, 4 at most. It runs on Cloudflare's network, outside yours, and sends no cookie or key. Only owners and editors can start it, 6 times in 15 minutes | Names aren't looked up first, so a public name can point at a private address. Cloudflare decides what such a request reaches |
| A web page gives the AI orders, or holds false facts | The page's text is handed over as material, apart from the instruction. The AI has no tools here, and its answer must fit a schema that has no place for a status, a definition or a target. Code checks that each fact's quote stands on the page word for word, and that each number in it stands in the quote. Whatever passes is a draft with its quote and page | A website can state something false in its own words. The person who approves has to notice |
| A harmful file in a brain import | 10 MB, 2,000 files and 1 MB for each file, counted while unpacking, so a small file can't grow without end. Paths outside the two known folders are refused, and no file is ever written to a disk. The reader knows only the few forms our own export writes, and refuses tags, anchors and anything else. You see each change before it's saved | Nothing known |
| A document runs code in someone's browser | Markdown is drawn part by part and never as HTML, so a tag stays plain text. Links open only http, https and email addresses. Pictures are shown as links | A link can still lead to a harmful website |
| A bad package | Few packages, exact versions, a lock file, a license check, and a scan for known problems on every pull request | A planted package that nobody has reported yet would pass |
| A bad update reaches installs | The Update job takes only a version tag that is on `main`. It opens a pull request, and a person merges it. An unhealthy version is taken back | Tags aren't signed yet (Gate B). Someone who controls the source repo could publish a bad version |
| A bad deploy or migration | Databases change first and only by adding. A failed change stops the deploy. A failed health check brings the old code back. A test runs every migration on filled tables | A rollback rehearsed on staging |
| Staging touches production | They share no database, bucket, queue, job or name, and CI fails if they ever do. Their Cloudflare keys sit in separate GitHub environments | The maintainer has to create those environments and their branch limits |
| A stranger's pull request carries harmful code | Checks run without secrets and with a read-only key. Nothing deploys before a person merges. Outside actions are locked to exact commits | Depends on GitHub's "approve all external contributors" setting |
| The Update job is misused in a copy | It runs only by schedule or by hand, never from outside events. It can write to its own repo only | It needs permission to write code and pull requests there |
| A lost or shared laptop | Sessions end after 7 days, or 24 hours without use, and "sign out everywhere" ends them all | Owners can't end someone else's session except by removing them |
| The maintainer's GitHub account is taken over | `main` and `dev` refuse direct pushes. Two-step sign-in is on the setup list | Signed tags |
| Someone floods the app | Limits on sign-in and setup. Cloudflare absorbs simple floods | Limits per person on heavy pages, when those exist |

## What we accept

- Whoever controls your Cloudflare account can read everything. Turn on two-step sign-in there.
- Whoever controls your GitHub copy can change what gets deployed. Keep it private, and turn on two-step sign-in there too.
- One person maintains this. Security reports get a reply within three working days, not within the hour.

## Not done yet

The check against [OWASP ASVS](https://asvs.owasp.org/) level 2 is planned before real customer data. So is the outside security test before the public release.
