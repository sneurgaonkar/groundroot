# Follow-ups

**Follow-ups** lists the customers who wait to hear from you. It needs HubSpot or Salesforce under [Connections](connect.md), with activity switched on, because it has to see when your team last wrote, called and met. Attio and Pipedrive give no emails to a program like this, so with them the page can't know and says so.

## Who is on the list

- **Waiting for an answer.** A customer wrote, one business day has passed, and there was no email from you, no call and no meeting since.
- **New leads nobody has answered.** Someone is new in the CRM, four working hours have passed, and there was no email from you, no call and no meeting with them or with their company. The newest come first. People from an import aren't listed.
- **The guest didn't come.** Your CRM has a meeting with the outcome "No show", and there was no email from you, no call and no next meeting since. It is on the list from the next day. Salesforce has no standard field for this, so with Salesforce nobody is listed here.
- **After a meeting.** Three business days have passed, and there was no email from you, no call and no next meeting.
- **Gone quiet.** An open deal had no contact for seven days, in either direction, and no meeting is ahead. For a deal with no contact yet, the days count from when it was created.

Each open deal is on the list once, with the first of these that fits. Meetings, emails and leads older than 30 days aren't listed. The page shows at most 40 new leads at once, so that the others keep their place.

An owner can change the numbers under **Follow-ups**, **Who is who**. There is none for a guest who didn't come. They are kept as an approved fact in the [Brain](brain.md), `definition.follow_up`, so you can see who changed them and when.

Good to know:

- **Accepted invitations, updates of a meeting and automatic replies don't count** as an answer. Notes and tasks don't either.
- **Business days are Monday to Friday** in your workspace's time zone. Groundroot doesn't know your holidays.
- **Working hours are 9 to 5 on those days.** A lead that comes in at night or on a weekend starts to wait at 9 on the next business day.
- **An answer to a new lead** is an email, a call or a meeting with them, or one with their company after they came in. An email to them from earlier that day counts too, because people often write first and add someone to the CRM afterwards. A lead without an email address and a company can't be matched to anything, so it isn't listed.
- **One meeting is one meeting,** also when it is in the CRM and in several calendars. Copies that start within 15 minutes of each other and have a customer in common are put together.
- **Two people with a Gmail address are two people.** With a free address, only the person counts, never what stands after the @.
- **Contact about one deal doesn't count for another** deal of the same company. Contact that names no deal counts for all of them.

## Done and Later

**Done** takes a customer off the list at once. An open deal comes back if it stays quiet for another seven days. **Later** takes them off until a day you pick, up to 90 days ahead. Anything newer, such as another email without an answer, brings them back sooner. **Put it back** undoes either.

Both only change this list. Nothing is sent, and nothing changes in your CRM.

## Lost deals worth another look

**Follow-ups**, **Lost deals** lists deals you lost whose reason has changed since:

- **The feature they missed is live now.** The reason in your CRM names it, and your approved facts in the [Brain](brain.md) say that it is live.
- **The date they named has come.** The reason says something like "ask again in May" or "locked in until March 2027". A month counts from its first day.
- **The company got active again,** by the same rule as in [Signals](signals.md).

Each one shows the old reason, what changed and the last quote from before the deal ended. **Start a draft** makes an outline from the recipe **Reopen a lost deal**, without AI and with what changed beside it. Nothing is sent. **Done** and **Later** work as above, with one difference: a deal marked as done stays off the list, unless a later date comes or the company gets active again.

Good to know:

- **A deal lost for a feature that isn't live is never listed,** also not when a date has come. The same goes for a reason that says a feature is missing but not which, or names one that the Brain doesn't know. The page says how many are left out.
- A reason in other words, such as "no way to swap shifts", can't be matched. Use the feature's name from the Brain in your CRM.
- If the CRM has no reason, a feature that the customer missed on a call stands in.
- Left out: deals lost less than 60 days or more than two years ago, companies with a newer deal, deals without a company, and every company where someone asked not to be contacted.
- An owner picks the field that holds the reason under [Connections](connect.md), in the settings of your CRM.
- Owners see all of these deals, and editors and readers their own. Readers see no reason, and only quotes marked safe to use, unless an owner opens calls to readers.

## When it can't know

A list like this can be wrong in a way that hurts: it says nobody answered, when someone did. So:

- If emails or calls aren't copied from the CRM, or the key may not read them, the page says so and lists nobody. Meetings may come from the CRM or from a calendar.
- Only the CRM's own meetings say that a guest didn't come. If they aren't copied, the page says that it can't know this, and lists the rest. A calendar alone doesn't tell, and neither does Salesforce. There, a meeting that a guest missed can stand under **After a meeting**.
- Uploaded files, sheets and other CRMs don't say who was written to. So leads that came from them are never listed as unanswered.
- The same goes until the first copy is complete.
- If the CRM's last news is from yesterday, the list is the one of yesterday, and says so. Time doesn't run on while we can't see.
- An email that never reached your CRM is unknown to us. Press **Done** if you already got back to someone.

The page looks again every 30 minutes while it is open. Emails, calls, meetings and new contacts come from HubSpot or Salesforce four times a day, at about 7, 11, 3 and 7, and once at night. So a lead can show up here a few hours late. A company that is new there comes in at night, so until then its first contact stands here without it.

## A note in Slack or Teams

Under **Clean-up**, **Automations**, you can add one that posts to Slack or Teams when a new lead has waited too long, by the hours you set here. It says how many, and never who. All who reached the limit in the same hour are one note. [More about automations](clean-up.md)

How fast new leads hear back, by source and by week, is in the [Funnel report](reports.md#funnel).

## Deals at risk

**Deals at risk** lists the open deals that need a look, the biggest first. Each has its reasons, and each reason opens the record that says so. There is no score and no forecast. It works with every CRM, also with uploaded files.

- **It was due to close.** The close date is over and the deal is still open.
- **They named a competitor.** The customer said the name of a competitor on a recorded call since the deal began. The [Brain](brain.md) has to know the name, and everyone on the call must have agreed to the recording. A call that names no deal counts only if the company has one open deal.
- **No next meeting is booked,** in your calendars or in the CRM. If neither is connected, the page says that it can't know this.
- **Only one person from the customer is involved.** Who counts is the same as under [Who is involved](accounts.md#companies) on the company's page. If your CRM links nobody to a deal, that is unknown, and it isn't a reason.
- **The close date moved to a later day** twice or more.
- **Longer in its stage than most won deals were.** It has been there longer than at least three in four won deals stayed in that stage of that pipeline. It takes five won deals to say so.
- **Nothing has changed for 60 days.** This and the passed close date follow the same rules as [Clean-up](clean-up.md), so the two pages never disagree.

Below the reasons is one next step for the most pressing one, and **Start a draft** opens the recipe in [Write](write.md) that fits. The steps are fixed sentences. No AI picks them.

A reason goes away by itself once your tools show that it no longer holds. There is no **Done** here, because nothing is settled by pressing a button.

## New leads without an owner

**New leads** lists the new leads of the last 30 days that nobody owns in your CRM, each with who could take it and the rule that says so. It only suggests. If you agree, set the owner in your CRM, and the lead leaves the list after the next sync. Groundroot never writes an owner.

The rules are tried from top to bottom, and the first that fits counts:

1. **The owner of the company** always comes first, if your CRM names one who is still there.
2. **Your own rules,** in the order you put them. Each can ask for a region, an industry or kind of company, and a number of staff, and names one person or several. A rule that asks for nothing fits every lead, so put it last.

If no rule fits, the page says so.

**Taking turns:** a rule with several people gives each lead a fixed draw among them. So a lead keeps its suggestion however often you look, and nothing has to be saved. Over many leads each person gets about the same number, but it isn't strictly one after the other. Leads from one company all go to the same person. If someone leaves, only their leads move.

Good to know:

- A lead counts as free if neither the lead nor its contact has an owner. Imports aren't listed.
- A detail that your CRM doesn't have, such as the region, never fits a rule that asks for it.
- If your CRM names no owner for any contact or company, the page says that it can't know which leads are free, and lists none.
- Owners and editors can change the rules. They are kept in Groundroot only.

Under **Clean-up**, **Automations**, you can add a note for Slack or Teams when new leads come in that nobody owns. It says how many, with a link to this page, and never who.

## Who sees what

Everyone sees their own list: the customers of the CRM owner with their email address. If the addresses differ, an owner of the workspace picks the right person under **Who is who**. A customer that nobody owns in the CRM is only on the list of everyone.

The list of who waits for an answer goes by who owns the deal, and not by who owns a contact. So a new lead is on someone's own list only if their company has an open deal, and then it is on the list of the deal's owner. All others are on the list of everyone, which owners of the workspace see.

Owners can open anyone's list, or everyone's. There is no count per person anywhere, and no ranking. Editors see their own. Readers see their own without the titles of emails and meetings and without contacts' names, and can't press **Done**.

**Deals at risk** follows the same rule: everyone sees the deals they own, and owners of the workspace can open anyone's or everyone's. Readers don't get the link to a draft. If readers may not open calls, they see a named competitor only from a quote that was marked safe to use.

**New leads** is the same list for everyone, because nobody owns these yet. Readers see the company and not the contact's name, and can't change the rules.

Your own count is on Home and above the briefs.

## Your activity

**Your activity** shows what you did with customers in each of the last 12 weeks, and so far in this one: emails sent, calls, meetings and deals won. It is a look back for yourself. **Nobody else sees it,** also not an owner.

Owners also see **The whole team**: one total for each finished week and kind, without names. Where fewer than four people did something in a week, there is no total, because it would point at one of them. Someone with two names in the CRM counts as one person. There is no ranking, no average per person and no sum over several weeks.

- Calendar notices and automatic replies aren't counted as emails. A meeting counts once, and not if it was canceled.
- A kind that isn't copied from the CRM is missing and not zero.
- An owner's own weeks show only if the email in the CRM is the one they sign in with. They can't link themselves to a colleague's name and look at that person's weeks.
- The export lists activities without who did them. Ask and assistants can't read them.

Someone who can open the CRM itself may still see there who did what.
