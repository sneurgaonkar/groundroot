# Threat model

What could go wrong, what stops it today, and what's still missing. Update this page with every new source and every new way the app acts on the outside.

**Status: Phase 1.** The app holds accounts, settings and a made-up company. It has no connections to other tools and no AI yet. It isn't ready for real customer data.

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
| Someone listens in on the network | Plain http is sent on to https before any page opens, and browsers are told to keep using https | Nothing known |
| Harmful input | Every body and query passes a schema and has a size limit. Database queries never contain typed text. An error shows a code, never details | Nothing known |
| A harmful or damaged uploaded file | Only owners can upload, 20 times in 15 minutes. A file may have 90 MB, 100,000 rows and 1,000 columns, and is read in small pieces, so it can't fill the memory. Workbooks, zips, PDFs and web pages are refused by their content, not by their name. Every record passes a schema. Cells are kept as plain text: no formula runs, and no file is ever opened as a page or offered for download. Stored parts are encrypted. Lists of rejected rows and errors give a row and a column, never the value | A later export to a spreadsheet must stop cells that look like formulas from running |
| A stolen database copy or backup | Backups and saved keys are encrypted with AES-256-GCM. Passwords are hashed. A value moved to another row won't open. Invite links are stored only as hashes | Names and emails of accounts are readable in the database itself. Cloudflare encrypts its disks |
| A weak or lost encryption password | Shorter than 32 characters is refused. A deploy never replaces one that exists | No way yet to change it and encrypt everything again |
| Someone hides their tracks | The activity log is written together with each change, and the database refuses to change or delete its rows | Someone with full access to the Cloudflare account can remove the rule or the database |
| Customer text ends up in logs | The logger takes a short list of fields and drops the rest. A test plants a made-up name, email and transcript line, runs every route, and fails if one turns up in a log, an error or a job. Cloudflare's own request logs are off | AI logs and saved workflow steps join the test when they hold anything |
| A stolen connection key | Not possible yet, because nothing connects | Phase 2: encryption, a list of allowed actions, quick disconnect |
| A call or web page that gives the AI orders | Not possible yet, because there is no AI | Release 1 and 2: fixed lookups, fixed answer shape, a person approves |
| The connection platform is broken into | Not possible yet | Phase 2: few permissions, transcripts never pass through it |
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
