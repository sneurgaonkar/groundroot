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
| `LOAD_EXPLAIN=1` | Shows how the database answers the slowest questions of each nightly step |
| `LOAD_PORT=4790` | The port. The data is in `.wrangler/load-` and the port, apart from your own. Each run starts it afresh |

For example, `LOAD_PARTS=reads LOAD_ONLY="Look up" LOAD_TIMES=20 npm run load` takes about three minutes.

The first time, get the browser with `npx playwright install chromium`.

## What it measures

- **Pages.** An owner opens every page in the menu, each report, the Playbook, a campaign, a draft, a chat with 49 questions, the settings pages, your data and the activity log in a real browser. The clock runs until the main content is drawn.
- **Reads.** Filters, the rows behind a number, the bridge, the activity log, looking up a person, the ready-made questions, the filters and searches in Voices, the rows behind a report, a chat that goes on without AI, a report made anew with Refresh, and the word search in 600,000 lines of calls.
- **25 people at once.** Three owners, eight editors and fourteen readers, each with their own account and address, pause for 2 to 10 seconds between steps. They mostly read, and sometimes save something. Any answer that isn't a good one counts as an error, and so does "too many tries".

- **A night.** What runs by itself: every report after a CRM sync, the finished weeks, the search index, the look for links, clean-up and the check of facts. It notes the time, the rows read and the memory. There is no target, but Cloudflare stops one question to the database after 30 seconds and gives the app 128 MB of memory. Anything over 5 seconds is marked.

"First day" is a new install before its first night. The finished weeks aren't saved yet, so the Numbers page counts them all.

"Measured" is the time that 95 in 100 stayed under. The first load of each page only fills the browser's cache and isn't counted. If something misses, it's measured a second time and that result counts. The first one stays in the table.

## Results

Measured on December 31, 2026, on a computer with 4 processors and nothing else running, 100 times each. It was done in two runs of the same app: first the pages, then the rest. Each time is the one that 95 in 100 stayed under, in seconds. Where a line covers several things, it's the slowest of them.

| What | Target | Now | Result |
| --- | --- | --- | --- |
| Numbers, any period, first day | 1.5 | 0.92 | Pass |
| Numbers, a number or bridge part with its rows, first day | 1.5 | 1.36 | Pass |
| Numbers, any period | 1.5 | 0.79 | Pass |
| Numbers, a number or bridge part with its rows | 1.5 | 1.36 | Pass |
| Home, also on the first day | 1.5 | 0.80 | Pass |
| Reports, all of them and each saved copy | 1.5 | 0.25 | Pass |
| Page groups, and one page group | 1.5 | 0.47 | Pass |
| Pipeline report with the deals in a stage | 1.5 | 0.67 | Pass |
| A report made anew with Refresh: pipeline | 1.5 | 1.10 | Pass |
| A report made anew with Refresh: the others | 1.5 | 0.74 | Pass |
| Campaigns, and a campaign's plan | 1.5 | 0.30 | Pass |
| A campaign's report | 1.5 | 1.07 | Pass |
| Follow-ups, with activity and who is who | 1.5 | 0.75 | Pass |
| Clean-up | 1.5 | 0.36 | Pass |
| Write, with a draft, topics, library and links | 1.5 | 0.67 | Pass |
| Signals | 1.5 | 0.64 | Pass |
| Ask with 200 saved answers, and a chat with 49 questions | 1.5 | 0.69 | Pass |
| Voices, 4 weeks and half a year | 1.5 | 0.86 | Pass |
| Playbook pages, weekly review, leadership summary, AI answers, accounts, runs, settings and the rest | 1.5 | 0.41 | Pass |
| Filter: this week, 4 weeks or a quarter, first day | 1 | 0.80 | Pass |
| Filter: two years, first day | 1 | 1.07 | **Miss** |
| Filter: this week, 4 weeks or a quarter | 1 | 0.67 | Pass |
| Filter: two years | 1 | 0.92 | Pass |
| Rows behind a number or the bridge | 1 | 0.65 | Pass |
| Rows behind a report | 1 | 0.53 | Pass |
| Accounts: a far page, a search, one company | 1 | 0.07 | Pass |
| Voices: filters, searches and the last page | 1 | 0.80 | Pass |
| Activity log | 1 | 0.02 | Pass |
| Look up a person who was on calls | 1 | 3.99 | **Miss** |
| Look up someone else by email | 1 | 0.94 | Pass, just |
| Look up someone else by name | 1 | 1.05 | **Miss** |
| Ready-made questions in Ask | 1 | 0.60 | Pass |
| A chat: open it, the list, go on without AI | 1 | 0.09 | Pass |
| A campaign's report, its numbers only | 1 | 0.76 | Pass |
| Follow-ups: everyone's, and the team's activity | 1 | 0.60 | Pass |
| Open a draft, open a library file | 1 | 0.48 | Pass |
| Word search in calls | 1 | 0.17 | Pass |
| 25 people at once for 15 minutes | 1 error in 1,000 | 0 in 4,331 | Pass |

**What misses, and why.**

- **Looking up a person who was on calls** takes 4 seconds. It reads every saved text in the app for their name and for longer pieces of what they said: drafts, chats, quotes, proposals and more. The app has many more of those than in the first version of this test, where it took 1 second. Going through them costs time, and no index can shorten that. A name alone reads the same tables in the database and lands just over the target. An owner does this rarely, and leaving something out would mean that a person isn't fully forgotten.
- **The two-year filter on the first day** is just over the target. Nearly all of its time goes into putting the history of 10,000 deals together. From the second day on it passes.

**What changed with this test.** The numbers are the same as before, and each of these was compared at full size. The time is the app's own work, without the browser, in seconds. It is the slower of two tries.

| What | Before | Now |
| --- | --- | --- |
| Numbers, last week or 4 weeks | 1.11 | 0.62 |
| Home | 1.11 | 0.63 |
| Page groups | 1.28 | 0.19 |
| The team's activity | 1.28 | 0.25 |
| Pipeline report, made anew | 2.54 | 1.06 |
| A campaign's report | 0.94 | 0.72 |
| Look up a person who was on calls | 7.58 | 4.05 |

**Slow when many people work at once.** Nothing failed with 25 people, and nobody was held back by a limit. But they waited much longer than one person does:

| While 25 people work | Middle | 95 in 100 under | Slowest |
| --- | --- | --- | --- |
| What a page asks for | 2.9 | 9.7 | 19.8 |
| Filters, rows and searches | 1.6 | 4.4 | 47.2 |
| Saving something | 1.5 | 5.8 | 10.1 |

The plan sets no time for this, only a number of errors, so the test shows it without a verdict. The reason: the database answers one question at a time, and each look at pipeline numbers keeps it busy for about half a second, because the whole history of deals is put together again. Cloudflare's database also takes one question at a time, so expect the same there. We didn't look into the one answer that took 47 seconds. These 25 people never stop for longer than 10 seconds, which is busier than most offices. Saving the finished history after each sync should help most, also with the two-year filter. That changes the database, so it needs a decision first, and it hasn't been tried.

### A night

Each step ran once.

| Step | Seconds | Rows read | Slowest question | Memory |
| --- | --- | --- | --- | --- |
| All reports after a CRM sync | 2.31 | 9.3 million | 0.56 | 19 MB |
| The pipeline report alone | 1.08 | 2.9 million | 0.58 | 15 MB |
| Each other report alone | 0.54 | 2.8 million | 0.29 | 32 MB |
| Finished weeks, the first time | 0.76 | 2.8 million | 0.69 | 15 MB |
| Finished weeks, any other night | 0.04 | 37,000 | 0.03 | 15 MB |
| Search index, with nothing new | 0.14 | 2.0 million | 0.13 | 14 MB |
| Search index, with 50 new calls | 0.47 | 3.3 million | 0.17 | 15 MB |
| Search index, made again | **9.00** | 17.2 million | 2.57 | 55 MB |
| The look for links in 100 pages | 3.23 | 1.7 million | 0.08 | 65 MB |
| Suggestions for clean-up | 0.76 | 1.6 million | 0.23 | 24 MB |
| Check of the approved facts | 0.31 | 330,000 | 0.04 | 18 MB |
| Tidying up | 0.00 | 5,000 | 0.00 | 15 MB |

One step is over 5 seconds: making the whole search index again. That happens when the last line it knew has gone, for example after you remove a source, and not on a normal night. It can't look up a single line, so it goes through the whole index for each 1,000 lines it adds. Its slowest question is still far from the 30 seconds. A small table in the search database, with an index on the kind and ID of each line, would save those passes. That changes the database, so it isn't done.

Memory is what the app held right after the step, with leftovers that weren't cleared yet. It can miss a short peak in between.

### Size of the database

Two years come to 801 MB in the main database and 49 MB in the search database. Cloudflare allows 10 GB for each, so this is about 8%. The largest parts:

| What | MB |
| --- | --- |
| Lines of calls | 214 |
| Daily numbers | 132 |
| Emails, calls and meetings from the CRM | 124 |
| Chats with Ask | 58 |
| Searches per week | 48 |
| History of deals | 44 |

Lines of calls are the largest, but they stop growing: transcripts are deleted after 180 days unless you choose otherwise, and the test keeps all 10,000 calls. Daily numbers and CRM activities are never deleted, so they grow for good, by about 66 and 62 MB a year here. If everything grew at this pace and nothing were ever deleted, the 10 GB would last for more than 20 years. A company with ten times the calls and activities would get there in a few years.

## What this can't show

Your computer isn't Cloudflare. A pass here means that the app's own work is small enough, not that every install is this fast.

- **Distance.** Here, the browser, the app and the database are in one place. On Cloudflare, each request travels to the app, and each question to the database travels again. A look-up of a person who was on calls asks the database about 490 times, mostly one after another. At 5 milliseconds each, that adds up to 2.5 seconds. The look for links asks 559 times, and making the search index again 507 times.
- **Processor.** Cloudflare's database may be slower or faster than this computer for the same question. The Numbers page reads about two million rows each time, and those also count toward the database's use on your Cloudflare plan.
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

`npm run test:unit -- src/sync/load.test.ts` loads 50,000 contacts, 20,000 companies and 10,000 deals with their history through a stand-in tool. The first load took 20 seconds and a second, nightly one 12. The targets are 3 hours and 30 minutes.

That is only our own part: saving, in 808 steps. It leaves out the slowest part, which is waiting for each tool to answer and for its limits, and it leaves out calls. Only a sync from a real test account can show those.
