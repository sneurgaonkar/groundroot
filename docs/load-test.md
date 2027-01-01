# Load test

`npm run load` checks Groundroot at the size in the plan: 50,000 contacts, 10,000 deals with their history, 10,000 calls and two years of daily numbers, reports, chats, drafts and signups. It runs the real, built app on your own computer. It needs no account, no key and no AI, and sends nothing out.

## Run it

```sh
npm run load
```

A full run takes about three hours, so it isn't part of `npm test`. Close other heavy programs first, also tests: they make every time wrong. It prints a table and ends with an error if anything misses its target. If you stop it, it prints what it has measured so far.

| Setting | What it does |
| --- | --- |
| `LOAD_SHORT=1` | A try of about 90 seconds, at a tenth of the size. It shows that the test works. Its times prove nothing |
| `LOAD_TIMES=10` | How often each thing is measured. Normally 100 |
| `LOAD_MINUTES=15` | How long the 25 people work |
| `LOAD_PARTS=pages,reads,crowd,night` | Only some of the four parts |
| `LOAD_ONLY="Look up,Home"` | Only what has one of these texts in its name |
| `LOAD_DISTANCE_MS=5` | Makes each trip to the database this much longer, as on Cloudflare. Normally none. The nightly part doesn't use it |
| `LOAD_EXPLAIN=1` | Shows how the database answers the slowest questions of each nightly step |
| `LOAD_PORT=4790` | The port. The data is in `.wrangler/load-` and the port, apart from your own. Each run starts it afresh |

For example, `LOAD_PARTS=reads LOAD_ONLY="Look up" LOAD_TIMES=20 npm run load` takes about three minutes.

The first time, get the browser with `npx playwright install chromium`.

## What it measures

- **Pages.** An owner opens every page in the menu, each report, the Playbook, a campaign, a draft, a chat with 49 questions, the settings pages, your data and the activity log in a real browser. The clock runs until the main content is drawn.
- **Reads.** Filters, the rows behind a number, the bridge, the activity log, looking up a person, the ready-made questions, the filters and searches in Voices, the rows behind a report, a chat that goes on without AI, a report made anew with Refresh, and the word search in 600,000 lines of calls.
- **25 people at once.** Three owners, eight editors and fourteen readers, each with their own account and address, pause for 2 to 10 seconds between steps. They mostly read, and sometimes save something. Any answer that isn't a good one counts as an error, and so does "too many tries".

- **A night.** What runs by itself: every report after a CRM sync, the finished weeks, the search index, the look for links, clean-up and the check of facts. It notes the time, the rows read and the memory. There is no target, but Cloudflare stops one question to the database after 30 seconds and gives the app 128 MB of memory. Anything over 5 seconds is marked.

"First day" is a new install after its first sync and before its first night. The history of deals is ready, but the finished weeks aren't saved yet, so the Numbers page counts them all.

"Measured" is the time that 95 in 100 stayed under. The first load of each page only fills the browser's cache and isn't counted. If something misses, it's measured a second time and that result counts. The first one stays in the table.

## Results

Measured on December 31, 2026, on a computer with 4 processors and nothing else running, 100 times each. It was done in two runs, one for the pages and one for the rest. Between them, only the nightly making of the history of deals changed. Each time is the one that 95 in 100 stayed under, in seconds. Where a line covers several things, it's the slowest of them.

| What | Target | Now | Result |
| --- | --- | --- | --- |
| Numbers, any period, first day | 1.5 | 0.59 | Pass |
| Numbers, a number or bridge part with its rows, first day | 1.5 | 0.64 | Pass |
| Numbers, any period | 1.5 | 0.42 | Pass |
| Numbers, a number or bridge part with its rows | 1.5 | 0.58 | Pass |
| Home, also on the first day | 1.5 | 0.46 | Pass |
| Reports, all of them and each saved copy | 1.5 | 0.30 | Pass |
| Page groups, and one page group | 1.5 | 0.52 | Pass |
| Pipeline report with the deals in a stage | 1.5 | 0.29 | Pass |
| A report made anew with Refresh: pipeline | 1.5 | 0.30 | Pass |
| A report made anew with Refresh: the others | 1.5 | 0.73 | Pass |
| Campaigns, and a campaign's plan | 1.5 | 0.34 | Pass |
| A campaign's report | 1.5 | 1.18 | Pass |
| Follow-ups, with activity and who is who | 1.5 | 0.81 | Pass |
| Clean-up | 1.5 | 0.40 | Pass |
| Write, with a draft, topics, library and links | 1.5 | 0.71 | Pass |
| Signals | 1.5 | 0.74 | Pass |
| Ask with 200 saved answers, and a chat with 49 questions | 1.5 | 0.78 | Pass |
| Voices, 4 weeks and half a year | 1.5 | 0.97 | Pass |
| Playbook pages, weekly review, leadership summary, AI answers, accounts, runs, settings and the rest | 1.5 | 0.50 | Pass |
| Filter: this week, 4 weeks or a quarter, first day | 1 | 0.37 | Pass |
| Filter: two years, first day | 1 | 0.62 | Pass |
| Filter: this week, 4 weeks or a quarter | 1 | 0.24 | Pass |
| Filter: two years | 1 | 0.49 | Pass |
| Rows behind a number or the bridge | 1 | 0.35 | Pass |
| Rows behind a report | 1 | 0.16 | Pass |
| Accounts: a far page, a search, one company | 1 | 0.07 | Pass |
| Voices: filters, searches and the last page | 1 | 0.78 | Pass |
| Activity log | 1 | 0.02 | Pass |
| Look up a person who was on calls | 1 | 3.80 | **Miss** |
| Look up someone else by email | 1 | 0.93 | Pass, just |
| Look up someone else by name | 1 | 1.05 | **Miss** |
| Ready-made questions in Ask | 1 | 0.23 | Pass |
| A chat: open it, the list, go on without AI | 1 | 0.08 | Pass |
| A campaign's report, its numbers only | 1 | 0.73 | Pass |
| Follow-ups: everyone's, and the team's activity | 1 | 0.60 | Pass |
| Open a draft, open a library file | 1 | 0.48 | Pass |
| Word search in calls | 1 | 0.16 | Pass |
| 25 people at once for 15 minutes | 1 error in 1,000 | 0 in 6,160 | Pass |

**What misses, and why.**

- **Looking up a person who was on calls** takes 4 seconds. It reads every saved text in the app for their name and for longer pieces of what they said: drafts, chats, quotes, proposals and more. The app has many more of those than in the first version of this test, where it took 1 second. Going through them costs time, and no index can shorten that. A name alone reads the same tables in the database and lands just over the target. An owner does this rarely, and leaving something out would mean that a person isn't fully forgotten.

**The history of deals is now kept ready.** Every number about deals comes from their history, and each question used to put it together again for all 10,000 deals. Now it is saved after each sync. The numbers are the same, and tests compare both ways. Each time is the one that 95 in 100 stayed under, in seconds:

| What | Before | Now |
| --- | --- | --- |
| Filter: two years, first day | 1.07 | 0.62 |
| Filter: two years | 0.92 | 0.49 |
| Numbers, a number or bridge part with its rows | 1.36 | 0.58 |
| Pipeline report, made anew | 1.10 | 0.30 |
| Pipeline report with the deals in a stage | 0.67 | 0.29 |
| Home | 0.80 | 0.46 |

When a deal or a stage changes, the saved history no longer counts, and the numbers come from the deals themselves again. That takes as long as in the "Before" column, until the sync ends or for 15 minutes at most.

**What changed before that.** The numbers are the same as before, and each of these was compared at full size. The time is the app's own work, without the browser, in seconds. It is the slower of two tries.

| What | Before | After |
| --- | --- | --- |
| Numbers, last week or 4 weeks | 1.11 | 0.62 |
| Home | 1.11 | 0.63 |
| Page groups | 1.28 | 0.19 |
| The team's activity | 1.28 | 0.25 |
| Pipeline report, made anew | 2.54 | 1.06 |
| A campaign's report | 0.94 | 0.72 |
| Look up a person who was on calls | 7.58 | 4.05 |

**When many people work at once.** Nothing failed with 25 people, and nobody was held back by a limit. They still wait longer than one person does, but much less than before the history of deals was kept, in seconds:

| While 25 people work | Middle | 95 in 100 under | Slowest | Before: middle | 95 in 100 under | Slowest |
| --- | --- | --- | --- | --- | --- | --- |
| What a page asks for | 0.4 | 1.8 | 6.1 | 2.9 | 9.7 | 19.8 |
| Filters, rows and searches | 0.3 | 1.2 | 9.8 | 1.6 | 4.4 | 47.2 |
| Saving something | 0.2 | 1.2 | 3.3 | 1.5 | 5.8 | 10.1 |

The plan sets no time for this, only a number of errors, so the test shows it without a verdict. The database answers one question at a time, and Cloudflare's does too. These 25 people never stop for longer than 10 seconds, which is busier than most offices.

The slowest answer is an owner looking up a person who was on calls. It asks hundreds of questions, one after another, and each waits its turn behind everyone else's. The run that took 47 seconds didn't name its slowest request, but when we ran the same version again, this look-up was the slowest, with 41 seconds. It now asks about 370 questions instead of 490, because short texts are read 1,000 at a time. On this computer that saves almost nothing. On Cloudflare, each question is a trip less.

### A night

Each step ran once.

| Step | Seconds | Rows read | Slowest question | Memory |
| --- | --- | --- | --- | --- |
| The history of deals, the first time | 0.48 | 1.0 million | 0.47 | 15 MB |
| The history of deals, after 200 deals changed | 0.77 | 2.1 million | 0.77 | 15 MB |
| The history of deals, with nothing new | 0.00 | 11 | 0.00 | 14 MB |
| All reports after a CRM sync | 1.51 | 7.4 million | 0.28 | 19 MB |
| The pipeline report alone | 0.26 | 1.1 million | 0.15 | 16 MB |
| Each other report alone | 0.50 | 2.8 million | 0.28 | 31 MB |
| Finished weeks, the first time | 0.37 | 1.7 million | 0.30 | 16 MB |
| Finished weeks, any other night | 0.03 | 37,000 | 0.02 | 16 MB |
| Search index, with nothing new | 0.14 | 2.0 million | 0.12 | 15 MB |
| Search index, with 50 new calls | 0.46 | 3.3 million | 0.16 | 15 MB |
| Search index, made again | **8.95** | 17.2 million | 2.58 | 55 MB |
| The look for links in 100 pages | 3.23 | 1.7 million | 0.08 | 68 MB |
| Suggestions for clean-up | 0.76 | 1.6 million | 0.23 | 25 MB |
| Check of the approved facts | 0.31 | 330,000 | 0.04 | 18 MB |
| Tidying up | 0.00 | 5,000 | 0.00 | 15 MB |

One step is over 5 seconds: making the whole search index again. That happens when the last line it knew has gone, for example after you remove a source, and not on a normal night. It can't look up a single line, so it goes through the whole index for each 1,000 lines it adds. Its slowest question is still far from the 30 seconds. A small table in the search database, with an index on the kind and ID of each line, would save those passes. That changes the database, so it isn't done.

Memory is what the app held right after the step, with leftovers that weren't cleared yet. It can miss a short peak in between.

### Size of the database

Two years come to 808 MB in the main database and 49 MB in the search database. Cloudflare allows 10 GB for each, so this is about 8%. The largest parts:

| What | MB |
| --- | --- |
| Lines of calls | 214 |
| Daily numbers | 132 |
| Emails, calls and meetings from the CRM | 124 |
| Chats with Ask | 58 |
| Searches per week | 48 |
| Changes of deals | 44 |

The history of deals that is kept ready takes 5 MB.

Lines of calls are the largest, but they stop growing: transcripts are deleted after 180 days unless you choose otherwise, and the test keeps all 10,000 calls. Daily numbers and CRM activities are never deleted, so they grow for good, by about 66 and 62 MB a year here. If everything grew at this pace and nothing were ever deleted, the 10 GB would last for more than 20 years. A company with ten times the calls and activities would get there in a few years.

### With the distance

Measured on January 1, 2027, with `LOAD_DISTANCE_MS=5 LOAD_PARTS=pages LOAD_TIMES=20`. Every trip to the database took 5 milliseconds longer, as it does on Cloudflare. It had the full size, but measured only 20 times each, and for a few minutes other tests ran beside it. All pages stayed under the target of 1.5 seconds. These were the slowest:

| What | Target | Measured | Result |
| --- | --- | --- | --- |
| A campaign's report | 1.5 | 1.11 | Pass |
| Voices, half a year | 1.5 | 0.87 | Pass |
| Ask, with 200 saved answers | 1.5 | 0.76 | Pass |
| Write, a draft | 1.5 | 0.73 | Pass |
| Follow-ups | 1.5 | 0.71 | Pass |
| Signals | 1.5 | 0.65 | Pass |
| Voices, 4 weeks | 1.5 | 0.59 | Pass |
| Numbers, open pipeline and its rows | 1.5 | 0.56 | Pass |
| Home | 1.5 | 0.39 | Pass |

A page asks the database at most six times in a row, and a test keeps it so: `test/trips.test.ts`.

## What this can't show

Your computer isn't Cloudflare. A pass here means that the app's own work is small enough, not that every install is this fast.

- **Distance.** Here, the browser, the app and the database are in one place. On Cloudflare, each request travels to the app, and each question to the database travels again. A look-up of a person who was on calls asks the database about 370 times, mostly one after another. At 5 milliseconds each, that adds up to 1.9 seconds. The look for links asks 559 times, and making the search index again 507 times.
- **Processor.** Cloudflare's database may be slower or faster than this computer for the same question. The Numbers page reads many rows each time, and those also count toward the database's use on your Cloudflare plan.
- **Limits.** Nothing here enforces Cloudflare's limits on the time, memory or processor time of one request, or on the size and the daily use of a database. Tests check the number and size of questions to the database.
- **Cold starts.** The app was always running already.
- **Other people's work.** A shared service has busy moments. This computer had none.
- **Typed questions in Ask.** They need the AI, so only the word search behind them is timed, straight on the database file. The time to the first words of an answer has its own test.
- **Everything the AI writes.** Drafts, reviews, summaries and answers were made by code or made up. How long the AI takes isn't in any line.
- **Search by meaning.** Its index exists only on Cloudflare. Voices was measured with the word search alone.
- **Other websites.** The look for links ran on pages that were already read, without the network.
- **The later pages on the first day.** Reports, campaigns, follow-ups, Write and the others were only measured after the first night.
- **Uploaded files.** The made-up company has none, and a look-up reads them too.

Before release, open the same pages on staging with made-up data of this size.

## Syncs

`npm run test:unit -- src/sync/load.test.ts` loads 50,000 contacts, 20,000 companies and 10,000 deals with their history through a stand-in tool. The first load took 21 seconds and a second, nightly one 13. The targets are 3 hours and 30 minutes.

That is only our own part: saving, in 818 steps. It leaves out the slowest part, which is waiting for each tool to answer and for its limits, and it leaves out calls. Only a sync from a real test account can show those.
