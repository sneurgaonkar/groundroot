# The reports

Website, Paid media, Email if you upload its results, Search, Content, AI assistants, Pipeline, Funnel and Win and loss, Revenue if you connect your billing, Signups if people can start your product by themselves, Product events if you turn on daily totals, and one for each [page group](#page-groups) you name. Each fits on one page and has the same parts in the same order: the main point in one sentence, at most five numbers, one chart with its table, what stands out, and the details in tables. Code counts all of it, never AI. Owners, editors and readers see the same.

Every report is about the last four whole weeks, next to the 28 days before. The Content report covers 12 weeks and the 12 before, because an article changes slowly. Win and loss covers 26 weeks, because few companies end enough deals in a month to say anything. Revenue covers the last whole month, next to the month before. "What stands out" follows [the same rules as everywhere else](numbers.md#above-or-below-the-usual), so a small difference is never called a change. Select a number to see what it means and the rows behind it.

## Website

Needs Google Analytics. Visits, visitors and key actions, then channels, landing pages and devices.

**Visitors can't be added up.** Someone who comes on Monday and on Thursday is one visitor, so seven daily counts say too much. Groundroot asks Google Analytics each day for the visitors of the last 7 and the last 28 days, and never adds those up. In the chart, someone who comes in two weeks counts in both.

**Landing pages** are the pages where visits start. Groundroot keeps the 25 busiest and counts the rest as one. The report shows ten. "–" means that a page wasn't kept on its own in those days, not that nobody came.

After an update from an earlier version, the next sync reads the last 26 weeks again, once, to fill this in.

## Paid media

Needs Google Ads or [a file with your ad spend](connect-files.md#what-to-export), and your CRM for the leads. Spend, clicks, leads and the cost of each lead, by platform, by campaign and by week.

**Leads are people.** They come from your CRM, from the channels you advertise on. Someone who sends a form three times counts once, on the first day. A person who was in your CRM before, from anywhere, isn't a new lead. The CRM decides which channel someone came from.

**The platform's own number stands beside it**, and it differs. A platform counts a form each time it is sent, counts it on the day of the click, which can be weeks earlier, and also counts people who saw an ad and came back another way. The two are never added up. Two platforms can also both claim the same person.

**Campaigns** are put together by name. Spaces, dashes and capitals make no difference, so "Clinics: Spring" in Google Ads and "clinics-spring" in a link are one row. If it is planned under Campaigns, it has the name you gave it there. Each planned one also has [its own report](campaigns.md#the-report-from-ad-to-deal), from the ad to the deal.

**Keywords, search terms and landing pages** come only from Google Ads with a key. Google keeps rare searches to itself, so those are under "All others". The leads there are Google's, because your CRM doesn't know keywords.

**Money in different currencies is never added up.** Only spend in your workspace's currency counts. The page names what it left out, and gives no cost per lead then.

If Google Ads is connected and a file has Google Ads too, only the connection counts for it.

## Email

Needs [a file from your email tool](connect-files.md#what-to-export), and your CRM for the leads. Click rate, leads from email, delivered emails, the share that arrived and the unsubscribe rate. Then each email, each week, and what came of it in the CRM.

**Every rate is a share of the emails that were delivered**, not of those that were sent. A file without a column for delivered needs one for bounced, because delivered is then sent less bounced. With neither, the report shows no rates. "Arrived" is the one exception: it is delivered as a share of sent.

**Opens stay small.** They are one line at the end and never a number of their own. Some mail programs, such as Apple Mail, open emails by themselves, so opens say little about who read one.

**Leads beside an email.** The campaign in the email's links has to have the same name as the email. Spaces, dashes and capitals make no difference. All other leads from email have a line of their own, so the lines add up to the total.

**Days.** Clicks, replies and unsubscribes count on the day the email was sent. Numbers of an email younger than three days are marked as incomplete, because people still click.

### What to look at first

One suggestion, or none. Rules in code pick it, never AI, and the first one that applies wins. It looks at the emails of the last four weeks. "Others" are all your emails of the last 26 weeks.

| Order | Look at | When |
| --- | --- | --- |
| 1 | Delivery | Less than 95% of an email to at least 100 people arrived, and at least five didn't |
| 2 | The list | At least five people marked it as spam, and that is 0.3% or more, the line that [Google sets for senders](https://support.google.com/a/answer/81126). Or at least five unsubscribed, clearly a higher share than of the others |
| 3 | The message | It arrived and people stayed, but the share who clicked is at least a quarter below the others. If clicks are fine or unknown, the same goes for replies |
| 4 | The day | The same as 3, but the others sent on that weekday do just as badly, and those on other days do better |

Rules 2 to 4 compare with at least three other emails, and only count what luck would show less than once in 100 times.

## A/B test

Two results in, one verdict out. It works for two emails, two ads or two pages. Type the numbers in, or pick two emails that you uploaded. Nothing you type is saved.

| Verdict | What it means |
| --- | --- |
| A won, or B won | If both were the same, luck would show a gap this large less than 5 times in 100 |
| No difference yet | The test was large enough to find the difference you care about, and there is none |
| Too early, about 400 more needed | It may still go either way. The number is for each version |

You say which difference would matter to you, such as 30% better. A small one needs many more people. Decide that, and the day you will look, before you start. If you look every day and stop at the first winner, you will find one by luck far more often than 5 times in 100.

**The math.** The verdict is Fisher's exact test, for differences in both directions. It is right for small counts too, where the usual shortcuts aren't. The number of people needed is for finding the difference four times out of five, with the usual formula for two shares and Fleiss's correction. It starts from the share of both versions together, so it is an estimate and is rounded up.

## Search

Needs Google Search Console with a key, or [a file with rankings](connect-files.md). Clicks with and without your name, and then five lists:

- **Pages and searches that won or lost clicks.** Only what [moved by more than luck](numbers.md#above-or-below-the-usual).
- **Just below the first page.** Searches where you are at place 10.5 to 20.5 on average, and that were seen at least 50 times.
- **Seen often, rarely clicked.** Searches at place 10.5 or better, seen at least 200 times, that get less than half of the clicks that your other searches get around the same place.
- **Pages that compete for the same search.** Google shows two or more of your pages, each for at least a fifth of the views.

The last three leave out searches with your own name. A file with rankings often has no clicks and views, so some lists stay empty, and the page says so. Google's own numbers are used if you have both, and the two are never added up.

## Content

Needs the list of your website's pages, which Groundroot reads by itself each night, and search numbers. Groundroot finds your website by your choice for Search Console, or by an approved public fact in Brain named `company.website` with the address in it. It knows a page is an article if the page says so itself, or if it has a date and stands with your other posts.

Each article gets one thing to do. The first rule that fits decides:

| | Rule | What to do |
| --- | --- | --- |
| 1 | Published in the last 90 days | Keep |
| 2 | Some of the 24 weeks have no search numbers | Keep |
| 3 | No click in 24 weeks, seen fewer than 50 times in the last 12, and fewer than 30 visits started there | If it hasn't been known for 90 days: keep. If a file says that no other website links to it: remove. Else: redirect |
| 4 | Another page of yours gets more clicks for the search it is seen for most, and that search is at least half of its views | Merge |
| 5 | At least 20 clicks before, and at least 30% fewer now. More than luck, and more than all your articles lost together | If it was changed in the last 56 days: keep. Else: refresh |
| 6 | At place 10.5 to 20.5 for its main search, and seen at least 100 times for it | Promote |
| 7 | Anything else | Keep |

The rules are in `src/metrics/content/rules.ts`. The sample company has 40 articles, and a test compares each with an answer key.

**Links.** Search Console can't tell a program who links to you. [Upload a list of links](connect-files.md) and Groundroot can tell what to redirect from what to remove. Without one, it never says "remove".

**The reason** beside each article is a sentence that code makes. At night, the AI may word it in a friendlier way, for up to 30 articles. It gets IDs in place of the numbers and searches, and code checks its sentence and fills them in. As soon as one of the numbers changes, code's sentence is back. If the AI is off, code's sentences stay.

**What it doesn't know.** An article can have readers from an email or a link that no tool counts. Read it before you take it down. Groundroot changes nothing on your website.

## Page groups

Pages that you launch together, such as one for each kind of customer, and judge together. An owner adds a group under **Settings**, **Page groups**, before the launch:

1. **Which pages.** The start of their addresses, such as `/for/`, with `*` for any part. Or a list of up to 1,000. They have to be in your website's sitemap.
2. **The launch day.** Pages that were online more than a week before it aren't counted.
3. **The rule.** After how many weeks you decide, and what has to be true by then: a share of the pages in Google's index, a number of clicks, or both.

**The rule can't be changed once the launch day begins,** and neither can the pages. A rule that is written after the first numbers proves nothing. For pages that are online already, add a group without a rule.

**When it counts.** Google's numbers come by whole weeks and up to three days late. So the time ends with the last day of a whole week, never sooner than you said, and the rule counts four days later. Then code says "met" or "not met", and that night writes down the numbers it stands on, so that later clicks don't change it. If something is missing that could tip it, the page says "not known yet".

**You decide.** Owners and editors press Continue, Pause or Stop. Groundroot notes who and when, and changes nothing on your website. After "Stop" it no longer asks Google about these pages.

**What Google has.** Each night, Groundroot asks Search Console about pages of your groups. That needs a connection with a key: a file can't tell. Google allows [2,000 such checks a day for a website and 600 a minute](https://developers.google.com/webmaster-tools/limits), for everyone who asks. Groundroot sends at most 500 a day for all groups together, so there is room left for your own. Pages that were never checked go first, and each group gets its turn. A page in the index is checked again after two weeks, any other after three days. The page says how far it got.

**By launch wave** puts the pages in rows by the week they went online. "The first week" is each page's first whole one, next to the first week of your other new pages, if there were at least five in the last 26 weeks.

Visits are known only for days when a page was among the 25 where most visits start.

## AI assistants

Needs Google Analytics, connected directly. Visits that came from ChatGPT, Perplexity and other assistants: which one, where people started, and whether they did a key action.

Google Analytics puts most of these visits under Referral. Groundroot takes them out and gives them a channel of their own, "AI assistants", everywhere: here, in Numbers, in Ask and in the weekly review. **That starts with the first whole week after the update.** Earlier weeks stay as they were, and the page names the week. So Referral can look lower from then on.

Many visits from an assistant's phone app don't say where they came from and count as Direct. The real number is higher.

## Pipeline

Needs your CRM. Open deals by stage, how the open pipeline moved, and what was opened, won and lost by source.

- **Stages.** Two pipelines can have stages with the same name. They are shown apart, with the pipeline in front.
- **Middle time in stage.** Half of the deals have been in that stage for longer, half for less. It counts from the last time a deal came into it.
- **Movement** adds up from start to end, as [the bridge](numbers.md#the-pipeline-bridge) does.

There is no score for the quality of a deal, because no tool gives us one we can explain.

## Funnel

Needs your CRM. It counts companies, not contacts: how many became a lead, were qualified, got a deal and became a customer.

A company counts once for each step, on the first day it got there. Five contacts from one clinic are one lead. A contact without a company can't be counted here, and the page says how many there are. The months follow your fiscal year.

"Where companies stop" follows the companies that became a lead in that time and says how far they are now. New ones have had little time, so the last steps still grow.

**How fast new leads hear back** shows the middle time to a first answer, by source and by week. Half of the leads heard back faster.

- It counts people, not companies. An answer is the first email, call or meeting with them or their company, as in [Follow-ups](follow-ups.md).
- Only working hours count: Monday to Friday, 9 to 5, in your workspace's time zone. An answer on a Saturday to a lead from that Saturday took no working time at all.
- Whoever still waits counts as the longest wait. So leads that nobody answers can't make the time look better, and there is a dash where too few have an answer.
- It is for the whole team. Who answered is never looked at, and there is no ranking of people.
- It needs emails and calls from HubSpot, and meetings from there or from a calendar. Without them it says that it can't know.

## Win and loss

Needs your CRM. Which deals ended in the last 26 weeks, how many of them were won, how large they were and how long they took. You see it by reason, industry, company size, source and competitor, and by what came up on calls.

**Every row starts with its number of deals.** A group with fewer than 10 has too few for a rate, so the page shows only the number. Select a number to open its deals, or the quotes from their calls.

**Where to do more, and where to stop** is decided by one written rule, never by AI. A group is named if all three are true:

1. It has at least 10 deals, and so do all others together.
2. Its win rate is at least 10 points away from that of all other deals.
3. Luck alone would do that less than once in twenty times.

It shows what **went together** with winning or losing, and never what made the difference. With many groups on one page, one can still stand out by chance. Read the deals first.

**The reason** is a field in your CRM. If the page says that none came in, an owner can pick the field under **Connections**, in the settings of your CRM. A reason that was used once or twice can be a sentence about a person. Such reasons are in one row, "Rarer reasons", and readers don't see their words.

**A competitor** is one you approved in the [Brain](brain.md). It counts for a deal if a customer named it on a call before the deal ended, or if the reason names it. **Topics** come from the quotes in Voices. Both look only at deals with something to read, because silence says nothing.

The win rate here is for 26 weeks. Numbers and Pipeline show 90 days, so theirs differs. Deals in another currency are left out, and the page says how many.

## Revenue

Needs [Stripe](connect.md#stripe) or [files from another billing tool](connect-files.md#what-to-export). What comes in each month from subscriptions, how that moved, and whether what sales won was billed. [What the numbers mean](numbers.md#recurring-revenue) has the rules.

**How it moved** has one row for each of the last 12 whole months. At the start, plus new, plus grown, minus shrunk, minus lost, is what there is at the end. Select an amount to see its customers.

**Each currency has its own tables,** and nothing is ever added across them. The numbers at the top are in your workspace's currency. If no customer pays in that, they are in the one that most customers pay in.

**Won deals beside what was billed** puts your CRM next to your invoices. It looks at companies whose first deal was won in the last two years, and adds up what was won and what was billed in the year from that month on. Each gap is a question:

- **Won, and nothing billed:** the deal was won at least 30 days ago, and there is no invoice. Was it forgotten, or is it in another tool?
- **Won, and billed in another currency:** which one is right? The two amounts aren't compared.
- **Billed less than was won:** by more than 10%, once the year is over. The deal may cover more than a year.
- **Billed more than was won:** by more than 10%. The customer may have bought more, and the CRM doesn't know.
- **Billed, and no deal was won:** the deal may be older than your CRM, or still open there.
- **Billed, and the company isn't known:** the customer's email doesn't lead to a company in your CRM.

A company that was billed before its first won deal isn't compared, because its invoices are for more than that deal.

## Targets in Pipeline and Funnel

If the [Brain](brain.md#targets) has an approved target for a number that fits the report, it shows what there is so far, the goal, and how much of the time has passed, in the same words as [Numbers](numbers.md#next-to-your-target). It is read each time you open the page, so a changed target shows at once. Funnel shows targets for new leads, qualified leads and deals created. Pipeline shows those for deals created, their value, and won revenue. Targets count contacts and deals, as Numbers does, while the steps of the funnel count companies.

## Signups

For companies whose product people can start by themselves. It needs [PostHog](connect.md#posthog), or a file from another product tool. Without one, the page isn't among the others under **All reports**. If your product doesn't send an event for real use yet, the report stops at the setup steps and leaves out who is stuck.

- **How far they got** follows everyone who signed up in the 28 days: each setup step, first real use, and who came back. "Came back" means that they were there again a day or more after their first real use. People can skip a step, so a later one can be higher.
- **Who is stuck** counts people who signed up at least seven days ago and haven't really used the product. The row is the last step they did.
- **From PostHog's number to this one** starts with what PostHog itself counts for the same event and the same days. It then takes away your own team, other domains and testers, each with its number, and ends at the number on the page. If anything is left over, it has a line of its own: someone signed up before too, was merged or changed in PostHog since, or asked to be forgotten.
- **In your CRM** says how many of them sales already knows, found by the fingerprint of the email.

Charts that you saved in PostHog aren't read, only its events. A chart there with other events, filters or days shows another number.

If the CRM is late or missing, only that last part says so. If PostHog is late, the signup numbers say so and the CRM's own reports don't change.

## Product events

Needs PostHog, with [daily totals](connect.md#posthog) turned on. How often each event happened, such as page views and clicks, next to the 28 days before, and how many people did it on an average day.

- **Only totals are kept.** Nobody can see here who did something, and Groundroot doesn't know either.
- **People are never added up over days.** Someone who comes on two days would count twice, so the report shows an average day.
- **Everyone counts,** your own team and testers too. The rules for signups don't apply here.
- **The 200 most frequent events are kept by name,** and the rest of each day as "All others". So is an event whose name may hold someone's email or phone number. The report lists 50.
- The first sync after you turn it on reads the last 26 weeks. Each later one reads the last days again, in case events came in late.

## How fresh it is

Each report is saved after a sync and says when it was put together. If something newer has come in, you see the last copy while a new one is made. **Refresh** makes one now, at most every two minutes.

A copy goes at once when a tool's data is removed or a person is forgotten. One made under another definition, currency, time zone or fiscal year is never shown.

You can put your own wording in place of a definition with an approved fact in Brain, such as `definition.visitors` or `definition.funnel_lead`. It changes the words, not how the number is counted.
