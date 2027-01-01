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

## Who sees what

Everyone sees their own list: the customers of the CRM owner with their email address. If the addresses differ, an owner of the workspace picks the right person under **Who is who**. A customer that nobody owns in the CRM is only on the list of everyone.

Groundroot doesn't copy who owns a contact or a lead in your CRM. So a new lead is on someone's own list only if their company has an open deal, and then it is on the list of the deal's owner. All others are on the list of everyone, which owners of the workspace see.

Owners can open anyone's list, or everyone's. There is no count per person anywhere, and no ranking. Editors see their own. Readers see their own without the titles of emails and meetings and without contacts' names, and can't press **Done**.

Your own count is on Home and above the briefs.

## Your activity

**Your activity** shows what you did with customers in each of the last 12 weeks, and so far in this one: emails sent, calls, meetings and deals won. It is a look back for yourself. **Nobody else sees it,** also not an owner.

Owners also see **The whole team**: one total for each finished week and kind, without names. Where fewer than four people did something in a week, there is no total, because it would point at one of them. Someone with two names in the CRM counts as one person. There is no ranking, no average per person and no sum over several weeks.

- Calendar notices and automatic replies aren't counted as emails. A meeting counts once, and not if it was canceled.
- A kind that isn't copied from the CRM is missing and not zero.
- An owner's own weeks show only if the email in the CRM is the one they sign in with. They can't link themselves to a colleague's name and look at that person's weeks.
- The export lists activities without who did them. Ask and assistants can't read them.

Someone who can open the CRM itself may still see there who did what.
