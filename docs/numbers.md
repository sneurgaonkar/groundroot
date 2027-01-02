# What the numbers mean

Code counts every number, never AI. Each one opens to the rows behind it. Owners, editors and readers all see them, and no row ever names a person.

The [reports](reports.md) are the quickest way in. Numbers is the place to look up one of them.

| Number | What it counts |
|---|---|
| New leads | Contacts created in your CRM. Contacts that came from an import are left out, and the page says how many. |
| Qualified leads | Contacts that sales accepted, counted on the day their stage first became qualified. |
| Deals created | New deals, on the day they were created. |
| Value of new deals | The first amount each deal was given, on the day it got it. |
| Open pipeline | The value of every deal that was open at the end of the period. |
| Pushed deals | Open deals whose close date moved to a later month. Each deal counts once. |
| Value of pushed deals | What those deals are worth. |
| Won revenue | The value of deals, on the day they were won. |
| Win rate | Deals won as a share of deals won or lost, over the 90 days that end with the period. One week is too short to say anything. |
| Visits | Visits to your website, as your analytics tool counts them. |
| Key actions | Actions on your website that you marked as important, such as a demo request. |
| Search clicks with your name | Clicks from Google where the search had your company or product name in it. |
| Other search clicks | Clicks from Google where it didn't. |
| Ad spend | What you spent on ads, as the ad platforms report it. |
| Cost per qualified lead | Ad spend divided by the qualified leads from the same channels. Channels without spend are left out. |

**When a contact is deleted or merged in your CRM.** A deleted contact stays counted as a lead of its day, without its name, so past weeks don't shrink. Merged contacts count as one lead.

## Days, weeks and quarters

A day starts at midnight in your workspace's time zone, also when the clocks change. Weeks start on the day you picked in Settings, and quarters follow your fiscal year.

## Above or below the usual

"Usual" is the middle one of the eight whole weeks before. A count is above or below it only when it is at least five and at least 20% away, and luck alone would rarely do that. Money and rates have to be further away than those weeks normally move. This says that a number moved. It never says why.

Home starts with "What stands out": up to three such numbers, how far off each is, and the channel or campaign where most of the difference is. For that, each part's usual level is its share of the eight weeks before, so the parts add up to the difference. A number whose data is late or not complete is named there and not judged.

The [weekly review](weekly-review.md) uses the same rules for its findings, and splits each one further.

With fewer than 20 contacts, nothing about contacts is compared, and the same goes for deals. One more or less would look like a big change.

**Between two periods.** The lists of pages and searches in the [Search and Content reports](reports.md) put one period next to the one before. Both can be high or low by luck, and there are hundreds of rows, where a few would look unusual by luck alone. So a row counts as moved only when the change is at least five and at least 20%, and more than three times what luck alone brings: the change divided by the square root of both numbers together is 3 or more.

## Next to your target

If your [Brain](brain.md#targets) has an approved target for a number, it stands beside it: what there is so far, the goal, and how much of the time has passed. For example: "28 so far, 62% of the goal of 45, with 70% of the month gone." It always covers the month, quarter or days that the target is for, up to now, whatever days you picked above.

That is all it says. Groundroot doesn't guess whether you will make it. It says 100% only when the goal is reached. The target of the made-up company never stands next to your own numbers.

## Searches by week

Numbers by day say how many clicks came from Google. To say which page and which search they came with, Groundroot also keeps search numbers by week, for 26 weeks.

**What is kept.** Each week has three kinds of rows that are never added to each other: a total for each page, a total for each search, and the two together. Google doesn't name rare searches, so the searches add up to less than the pages.

**How much is kept.** At most 1,000 pages, 1,000 searches and 2,000 pairs of the two a week. Half of them are the ones with the most clicks. The other half are the most seen of the rest, because a page that is seen and never clicked is what someone can work on.

| Why these limits | |
| --- | --- |
| What Google gives | At most 50,000 rows a day for each kind of search, sorted by clicks. One question returns up to 25,000 rows, and Groundroot asks three a week, for 10,000 each. That is far below [Google's limits](https://developers.google.com/webmaster-tools/limits) of 1,200 questions a minute for a website |
| What the database holds | 4,000 rows a week make 104,000 in 26 weeks, about 55 MB with their indexes. D1 allows 10 GB, or 500 MB on Cloudflare's free plan |
| What a night costs | One or two weeks are read again, so at most 8,000 rows are written. The first load writes all 26 weeks, one at a time |
| What a person reads | A list in a report shows ten rows, or a hundred articles |

**When a week was full,** a smaller page can be missing from it. It then had at most as many clicks as the last one that was kept for its clicks. Groundroot counts with that before it calls something a loss, so a page never looks like a loser only because it was left out. The report says when a week was full.

**The newest week** can still go up for three days after it ends, and the reports mark it "Not final". It is read again each night until then. After that it stays as it is.

A search with an email address or a long number in it is never kept. See [what is stored](privacy.md).

## The pipeline bridge

It explains how the value of open deals went from the start of a period to its end:

open at the start + new + raised − lowered − won − lost = open at the end

It always adds up, because all parts come from the same history. Some deals need a rule:

- **Won or lost, then opened again.** In the same period, it counts as if it never closed. Later, its value comes back through "raised".
- **Deleted, or merged into another deal.** It leaves through "lowered" on that day. It isn't lost. If it was also created in that period, it isn't counted at all.
- **Changed after it closed.** A new amount changes nothing.
- **No history,** such as from an uploaded file. It counts at the amount we know, from the day it was created until it closed. The page says how many deals that is.
- **No amount.** It adds nothing, and the page says how many there are.
- **Another currency.** It is left out and counted. Amounts in different currencies are never added up.

Groundroot keeps this history ready after each sync, so that pages open fast. When a deal, a stage or your currency changes, the kept one no longer counts. Until a new one is made, 15 minutes later at most, the numbers come straight from the deals. They are the same, and only take a little longer.

Moved close dates are shown next to the bridge. They change when money may come, not how much is open.

Deals that were deleted before Groundroot was connected can't be seen, so older weeks can be slightly off.

## Recurring revenue

What your subscriptions bring each month, as it stood at the end of the month. A yearly price counts with a twelfth of it. A subscription whose payment is late still counts.

at the start + new + grown − shrunk − lost = at the end

- **A customer** is a company. Two subscriptions, or two customers in the billing tool, that belong to one company count as one. A customer whose company isn't known stands alone.
- **New:** paid nothing the month before. Someone who left and came back is new again.
- **Grown and shrunk:** paid in both months, and a different amount.
- **Lost:** pays nothing any more. Someone who canceled counts once the subscription has ended.
- **Another currency** is counted on its own. A customer who changes the currency is lost in the one and new in the other.

**Billed** is what you sent invoices for in a month, without tax and less what was credited. **Paid** is what has come in for those invoices so far. They differ from recurring revenue, because a yearly customer is billed once a year.

## When two tools have the same thing

Only one tool is used for each kind of number, so nothing counts twice. A real tool wins over the sample company, one that is connected over one that isn't, HubSpot over Salesforce, Salesforce over Attio, Attio over Pipedrive and Pipedrive over another CRM, and then the one you connected first. The page names the tool it uses.

While the sample company is still loaded, the numbers that your tools don't bring yet come from it and are marked "Sample". They are never added to yours. A number that would need both, such as cost per qualified lead with your contacts and the sample's spend, isn't worked out. "What stands out" looks at your own numbers only.

## Your own definitions

An approved fact in Brain can replace the wording of a number, and for some also its rule:

| Fact | What its rule may say |
|---|---|
| `definition.lead` | `{ "leave_out": "imports" }` or `{ "leave_out": "nothing" }` |
| `definition.brand_search_terms` | `{ "contains": ["your name", "your product"] }` |
| `definition.qualified_lead`, `definition.won`, `definition.lost` | Only the standard rule for now. |

A rule that Groundroot can't follow is never half followed. The number is counted the standard way, and a note says so.

Each approval, and each time a definition loses its approved fact, raises the number's version by one.

## Saved weeks

Every night at 4:45, after the tools have sent their data, each finished week is saved once for each version of a definition. A week that a tool is still filling in is marked "Not complete" and brought up to date until it is. After that it never changes. If records in the tool change later, the number for that week shows both what it is now and what it was then.

"Not known" means that nothing was sent, which is not the same as zero.

If an owner [leaves something of a CRM out](connect.md#choose-how-a-tool-syncs), past weeks are counted again without it, and every number it touches says what is left out. The weeks that were saved before stay as they are. They show again once everything counts again.

## When a number is late

"Late" means one of two things, on every page and in every alert:

1. The tool had no good sync for more than 26 hours. A tool that an owner syncs only by hand is never late.
2. Its syncs work, but the newest day in its data doesn't move.

For the second one, the tool's answer looks the same whether nothing happened or something broke. So your own last eight weeks decide:

- Google Analytics may be two days behind and Search Console three. That is normal for them.
- A missing day only counts if that weekday had data in at least six of the eight weeks.
- It takes three such days, in a gap longer than any other in those weeks.

So a quiet weekend, a holiday, a new website, a tool you just connected and a site with few visits don't raise an alert. A website that is never empty does, three days after its data should have been there. Until then, days without data count as zero visits. A long break that is new for you, such as two weeks closed over New Year, can raise it once. It goes away with the next new day.

Only Google Analytics and Search Console are judged by their days. An ad spend file has no days while every campaign is paused. A CRM, calls and calendars have no days at all, and a week without a new deal is normal. For them, the first rule counts, and once a week Groundroot compares how many records it has with the CRM.
