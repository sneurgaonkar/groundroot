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
| Briefs, and plans against a competitor | Yes | No |
