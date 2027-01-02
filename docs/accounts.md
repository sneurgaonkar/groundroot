# Accounts and meeting briefs

**Accounts** shows what you know about each company, and a half-page brief before each meeting. It needs a CRM under [Connections](connect.md). Briefs also need a calendar.

## Briefs

The evening before, at 6 PM in your workspace's time zone, Groundroot writes a brief for each of tomorrow's meetings with someone from a company in your CRM. In the morning it looks again, so a meeting that was moved or added late has one too. Press **Open tomorrow's briefs** to read, copy or print them.

A brief has:

- **Who's coming.** The guests who are contacts in your CRM. The others are only counted.
- **Where things stand.** The open deal's stage, value and planned close date, the last change, the last call, and which of your approved facts about your ideal customer it fits.
- **A competitor,** if one came up on an open deal: which, when last, your record against it, and a link to the [plan](#a-plan-for-a-deal-with-a-competitor).
- **What they last said.** Up to three quotes, word for word, from calls whose recording was agreed to.
- **A summary and three questions.** The AI writes these from the facts above.

**Every line leads to where it comes from.** Code puts in each number, date and quote. The AI only writes the words around them, and what doesn't pass the checks isn't shown. The brief says when something is missing.

Good to know:

- **No known company, no brief.** Groundroot compares the domains of the guests' emails with the companies in your CRM. If none matches, or two companies do, it counts the meeting and guesses nothing. Free addresses, such as Gmail's, never match.
- **Something changed?** If the deal, a quote or the time of the meeting changed since the brief was written, you see today's facts and **Make it again**. The old summary isn't shown.
- **Without AI,** or once its monthly limit is reached, you get the facts and quotes without a summary and questions.
- **Up to 40 meetings a day are shown.** The evening writes 30 briefs, and the next morning goes on with the rest. For any meeting, you can press **Make a brief now**.
- A brief is deleted 30 days after its meeting.

Above the briefs is a link to the customers who [wait to hear from you](follow-ups.md), with how many there are.

## Companies

Companies with a meeting coming up are first, then those with an open deal, then those you called lately. Each company's page has its deals, quotes, promises made on calls, and what happened day by day. If you [bring in support tickets](connect-files.md#support-tickets-as-a-file), it also says how many are open, how many of them are urgent, since when, and what they are about. Meeting briefs say the same. The AI gets none of it.

**Who is involved** lists the contacts on each open deal by what they do: decide, pay, use it, or check it. If no deal is open, you see the newest one.

- **Who counts:** contacts that your CRM links to the deal or has an email, call or meeting with about it, those who were added here, and guests of the company's calendar meetings. Only people who are already in your CRM. Someone who is in there twice with the same email counts once.
- **Where a role comes from:** what someone in your team set here comes first, then the buying role in your CRM, then a guess from the job title. A guess is marked as one and never saved. "Champion" and "Influencer" aren't one of the four roles, so they are shown in the CRM's words.
- **Who is missing:** Groundroot compares the deal with the [personas in the Brain](brain.md). It says if nobody on the deal has the role of one, or if nobody has talked to them yet. A persona needs words such as "signs the contract", "holds the budget" or "uses it every day". An email that only you sent isn't a talk.
- **Change** sets another role, and **Add a contact** puts someone from your CRM on the deal. Both are kept in Groundroot only. Nothing changes in your CRM.

**Your ideal customer** compares the company with each approved fact in the [Brain](brain.md) that says who your best customers are. The answer is yes, no or unknown, with the reason. There is no score. If a fact is only a sentence, or your CRM doesn't have the detail, the answer is unknown and says why.

**Promises from calls** are picked out of what was said. Groundroot can't tell whether one was kept. So an owner or editor presses **Mark as done** when it was, and **Undo** takes that back. It changes only this page, and a new brief no longer mentions the promise. The tick goes with the call. The name of the call opens it, with its [write-up](calls.md#write-up-a-call).

## Lists of companies to win

Under **Accounts**, **Target lists** holds the companies you want to win next. Each list has a name and someone who looks after it. An owner or editor presses **New list** and starts it in one of three ways:

- **By hand.** Find a company by its name and press **Add**.
- **From a file.** Upload a CSV file with a column for the website or the name. Groundroot looks for each by its website first, then by its full name. It tells you which ones it doesn't know and which names belong to more than one company. It never guesses, and it doesn't keep the file.
- **From what companies have in common:** industry, region, number of staff, the owner in your CRM, or never having had a deal. The list is filled once. A company that fits later doesn't join by itself.

Only companies in your CRM can be on a list. Groundroot doesn't sell or look up companies or contacts. New ones come in with your CRM, or from a file under [Connections](connect.md). A list changes nothing in your CRM. You can have 50 lists, each with up to 500 companies.

For each company you see whether it fits your ideal customer, how many contacts you have, the last contact, the meetings of the last twelve weeks, and the open deal. The last line adds up each column. **By week** shows the same for the whole list: how many companies you were in contact with, meetings and new deals.

Good to know:

- **Last contact** is the newest email, call or meeting, by either side. Calendar notices and meetings that didn't take place don't count. If your CRM doesn't give emails or calls, the page says so.
- **A meeting** that is in the calendar and in your CRM at the same time counts once.
- **The value of open deals** has only those in your workspace's currency. The page says how many others there are.

**More like the ones you won** lists companies in your CRM that never had a deal and aren't on the list. Each one shares at least two of these with customers you won: industry, size, and where it came from. You see what it shares, and how many of your customers have the same. At least three customers must have it, and at least one in ten. There is no score.

## News about the companies on a list

An owner can press **Turn news on** on a list's page. It's off until then. From the next night on, Groundroot visits each company's public website about once a week and keeps what the company says about itself:

| You see | What it means |
| --- | --- |
| New funding | It raised money or got a loan |
| New product | It brought out something new |
| New office or region | It opens a place, or starts in a new region |
| A merger or a purchase | It buys, joins or is bought |
| New job in a team you serve | An open job has the name of a persona in Brain, such as `persona.office_manager` |
| A job ad names a tool | The ad names a CRM or marketing tool that Groundroot knows, or a competitor in Brain |

Each piece has its day, a link to the page, and the sentence word for word. News without a day on the page isn't shown, and neither is news older than 90 days. A job has the day on which we first saw it. You find news on the company's page, in the brief for its next meeting, and under **Signals**. **Dismiss** puts one away for good.

- It reads the company's own website from your CRM, and its jobs on the job board Lever if the careers page leads there. Other job boards and public filings are left out, because they don't clearly allow it.
- A page that asks programs not to visit is left alone. The list's page tells you which companies those are, and which have no website in your CRM.
- At most 100 pages a night are opened for all lists together. With many companies, a round takes longer than a week.
- It's about companies. Sentences that name a person are left out.
- The AI decides which sentences are news, so nothing is visited while it is off or its limit is used up. Some websites build their pages in the browser, and we can't read those.

## Customers and their renewals

Open **Accounts**, then **Customers**. A company is a customer once your CRM has a won deal or a contract with it, or your [billing tool](connect.md) has a subscription. Someone whose subscriptions have all ended isn't one any more.

For each customer you see since when, what they bought, when it renews, the last contact, and how many promises from calls are open. If PostHog or a file of another product tool says who uses your product, you see that too.

**Renewal dates are never guessed.** They come from a field in your CRM that an owner [picks](connect.md#pick-your-own-fields-from-a-crm), or from a [file](connect-files.md). A customer without one is listed as **Date missing**, and one whose date is over as **Date has passed**. The end of a billing period isn't used, because many pay by the month and sign for a year.

Two short lists come first. There is no score. Each reason opens what it stands on.

**Renewal coming, and something is wrong:** the renewal is in the next 90 days, and at least one of these is true:

- An urgent ticket is open.
- A payment is late.
- Nobody was in contact for 60 days. Emails, calls and meetings have to be copied from your CRM for this. If they aren't, the page says that it can't tell.
- Nobody there used the product for 30 days, although some did before.
- They named a problem, a missing feature or a competitor on a call in the last 90 days.
- A promise from a call isn't ticked off after two weeks.

**May be ready for more:** they talked about a new place, team or region in the last 180 days, or at least three of their people signed up in 30 days and that is at least twice as many as in the 30 before. Nobody is on this list with whom something is wrong, whenever they renew.

What someone said before they bought doesn't count for either list. It was about the sale.

**The renewal brief** is half a page: what to do, what is wrong, what works for them, and the open promises. Press **Open the brief** from 90 days before the renewal. In the last 30 days, its steps are about settling the terms. If something is wrong, it says how to put that right first, and nothing about selling more. Code puts it together from your records each time you open it. No AI has a part in it.

## A plan for a deal with a competitor

When a customer names a competitor on a call, and the deal is open, the company's page shows **Competitors in an open deal**. Press **Open the plan**. It is one page:

- **Three questions to ask**, **where you win** and **where you lose**, word for word from the competitor's card in the [Brain](brain.md). If the card doesn't say, the plan tells you, and you can add it there.
- **What was said**, newest first, with a link to the call.
- **Your record**: how many deals against this competitor you won and lost in the last 24 months, and the newest five. A win rate is there only from ten deals on. With no such deal yet, it says so.

Good to know:

- Only competitors that someone approved in the Brain are looked for, by their exact name.
- Each competitor has one plan for a deal, however often it comes up.
- If an owner turned on [notes, meetings, calls or emails from your CRM](connect.md), those are looked at too.
- A past deal counts if a customer named the competitor on a call before it ended, or if the won or lost reason in your CRM does. Deals where nobody wrote it down are missing.
- No AI has a part in it. To hear when a competitor comes up, add an [automation](clean-up.md#automations).

## Who sees what

| | Owner and editor | Reader |
| --- | --- | --- |
| Companies, deals, what happened | Yes | Yes, without the titles of meetings and calls |
| Names and job titles of contacts | Yes | Only how many there are, also for each role in a deal |
| Quotes | Yes | Only quotes marked safe to use, unless an owner opens calls to readers |
| Customers, renewal dates and the reasons | Yes | Yes, without the words from calls |
| Briefs, also before a renewal, and plans against a competitor | Yes | No |
| Target lists | Yes, and can change them | Can look at them |
| News about companies | Yes, and can dismiss it. Only an owner turns it on | Yes |
