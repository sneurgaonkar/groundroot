# Load test

`npm run load` checks Groundroot at the size in the plan: 50,000 contacts, 10,000 deals with their history, 10,000 calls and two years of daily numbers. It runs the real, built app on your own computer. It needs no account, no key and no AI, and sends nothing out.

## Run it

```sh
npm run load
```

A full run takes about an hour and a half, so it isn't part of `npm test`. Close other heavy programs first. It prints a table and ends with an error if anything misses its target.

| Setting | What it does |
| --- | --- |
| `LOAD_SHORT=1` | A try of about 90 seconds, at a tenth of the size. It shows that the test works. Its times prove nothing |
| `LOAD_TIMES=10` | How often each thing is measured. Normally 100 |
| `LOAD_MINUTES=15` | How long the 25 people work |
| `LOAD_PARTS=pages,reads,crowd` | Only some of the three parts |
| `LOAD_ONLY="Look up,Home"` | Only what has one of these texts in its name |
| `LOAD_PORT=4790` | The port. The data is in `.wrangler/load-` and the port, apart from your own. Each run starts it afresh |

For example, `LOAD_PARTS=reads LOAD_ONLY="Look up" LOAD_TIMES=20 npm run load` takes about three minutes.

The first time, get the browser with `npx playwright install chromium`.

## What it measures

- **Pages.** An owner opens every page in the menu, the settings pages, connections, your data and the activity log in a real browser. The clock runs until the main content is drawn.
- **Reads.** Filters, the rows behind a number, the bridge, the activity log, looking up a person, the ready-made questions, the filters and searches in Voices, and the word search in 600,000 lines of calls.
- **25 people at once.** Three owners, eight editors and fourteen readers, each with their own account and address, pause for 2 to 10 seconds between steps. They mostly read, and sometimes save something. Any answer that isn't a good one counts as an error, and so does "too many tries".

"First day" is a new install before its first night. The finished weeks aren't saved yet, so the Numbers page counts them all.

"Measured" is the time that 95 in 100 stayed under. The first load of each page only fills the browser's cache and isn't counted. If something misses, it's measured a second time and that result counts. The first one stays in the table.

## Results

Measured on December 30, 2026, on a shared computer with 4 processors and a load of about 1. Each time is the one that 95 in 100 stayed under, in seconds. Where a line covers several things, it's the slowest of them. "Before" is the app before the changes that came with this test, measured 10 times each. "Now" is measured 100 times each.

| What | Target | Before | Now | Result |
| --- | --- | --- | --- | --- |
| Numbers, any period, first day | 1.5 | 4.49 | 0.87 | Pass |
| Numbers, a number or bridge part with its rows, first day | 1.5 | 2.66 | 1.30 | Pass |
| Numbers, any period | 1.5 | 2.05 | 0.68 | Pass |
| Numbers, a number or bridge part with its rows | 1.5 | 1.74 | 1.16 | Pass |
| Home, first day | 1.5 | 1.46 | 0.74 | Pass |
| Home | 1.5 | 0.88 | 0.63 | Pass |
| The nine other pages | 1.5 | 0.36 | 0.37 | Pass |
| Filter: this week, 4 weeks or a quarter, first day | 1 | 2.55 | 0.74 | Pass |
| Filter: two years, first day | 1 | 2.64 | 1.01 | **Miss** |
| Filter: this week, 4 weeks or a quarter | 1 | 0.99 | 0.59 | Pass |
| Filter: two years | 1 | 1.70 | 0.87 | Pass |
| Rows behind a number | 1 | 0.94 | 0.65 | Pass |
| Rows behind the bridge | 1 | 0.85 | 0.67 | Pass |
| Accounts, measured 20 times | 1.5 | | 0.37 | Pass |
| Accounts: a far page, a search, one company, measured 20 times | 1 | | 0.16 | Pass |
| Activity log | 1 | 0.02 | 0.02 | Pass |
| Look up a person who was on calls | 1 | 2.19 * | 0.99 | Pass, just |
| Look up anyone else, by email or name | 1 | 1.07 * | 0.57 | Pass |
| Ready-made questions in Ask | 1 | 1.47 | 0.55 | Pass |
| Word search in calls | 1 | 0.15 | 0.15 | Pass |
| 25 people at once for 15 minutes | 1 error in 1,000 | | 0 in 4,183 | Pass |
| Voices, 4 weeks † | 1.5 | | 0.47 | Pass |
| Voices, half a year † | 1.5 | | 0.80 | Pass |
| Filters and word search in Voices † | 1 | | 0.78 | Pass |

\* With an earlier version of the made-up calls, in which people repeated each other more than in real life.

† Measured later that day, 40 times each, with 10,000 calls and 30,000 quotes. Search by meaning isn't in it, because its index exists only on Cloudflare. The other lines, and the 25 people, weren't measured again with the 30,000 quotes.

**What still misses.** The two-year filter on the first day sits at its limit. A small change after this run brought it to 1.00 in one run of 100 and to 1.09 in another, while other programs kept the computer busy. From the second day on it passes.

**Slow when many people work at once.** Nothing failed with 25 people, and nobody was held back by a limit. But they waited much longer than one person does:

| While 25 people work | Middle | 95 in 100 under | Slowest |
| --- | --- | --- | --- |
| What a page asks for | 3.1 | 10.4 | 19.4 |
| Filters, rows and searches | 1.7 | 3.9 | 14.8 |
| Saving something | 1.1 | 2.5 | 3.6 |

The plan sets no time for this, only a number of errors, so the test shows it without a verdict. The reason: the database answers one question at a time, and each look at pipeline numbers keeps it busy for about half a second, because the whole history of deals is put together again. Cloudflare's database also takes one question at a time, so expect the same there. These 25 people never stop for longer than 10 seconds, which is busier than most offices. Saving the finished history after each sync should help most, because putting it together is more than half of that work. That changes the database, so it needs a decision first, and it hasn't been tried.

## What this can't show

Your computer isn't Cloudflare. A pass here means that the app's own work is small enough, not that every install is this fast.

- **Distance.** Here, the browser, the app and the database are in one place. On Cloudflare, each request travels to the app, and each question to the database travels again. A look-up of a person asks the database about 130 times, one after another. At 5 milliseconds each, that adds more than half a second.
- **Processor.** Cloudflare's database may be slower or faster than this computer for the same question. The Numbers page reads about a million rows each time, and those also count toward the database's use on your Cloudflare plan.
- **Limits.** Nothing here enforces Cloudflare's limits on the time, memory or processor time of one request, or on the size and the daily use of a database. Tests check the number and size of questions to the database.
- **Cold starts.** The app was always running already.
- **Other people's work.** A shared service has busy moments. This computer had none.
- **Typed questions in Ask.** They need the AI, so only the word search behind them is timed, straight on the database file. The time to the first words of an answer has its own test.
- **Uploaded files.** The made-up company has none, and a look-up reads them too.

Before release, open the same pages on staging with made-up data of this size.

## Syncs

`npm run test:unit -- src/sync/load.test.ts` loads 50,000 contacts, 20,000 companies and 10,000 deals with their history through a stand-in tool. The first load took 20 seconds and a second, nightly one 12. The targets are 3 hours and 30 minutes.

That is only our own part: saving, in 808 steps. It leaves out the slowest part, which is waiting for each tool to answer and for its limits, and it leaves out calls. Only a sync from a real test account can show those.
