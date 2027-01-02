# Clean-up and automations

The **Clean-up** page finds records in your CRM that need a look, and can change close dates for you. Owners and editors can use it. It uses no AI.

## What it finds

Groundroot looks every morning, after the night's sync. **Look again now** does the same at once.

| Suggestion | The rule |
| --- | --- |
| Quiet deals | An open deal with no change for 60 days |
| Close dates that have passed | An open deal that should have closed by now |
| Deals without a close date | An open deal where it is empty |
| Deals that went back a stage | It went from one stage to another, and nearly every other deal goes the other way. A move to another pipeline doesn't count |
| Contacts that may be the same person | The same email, or the same full name at the same company |
| Companies that may be the same | The same website |
| Companies without a website | All their contacts use one address, and no other company has it |

For each one you can open the record in HubSpot, or look it up in your CRM, press **I fixed it**, or press **It's fine**. What is fine stays away until the record changes. A suggestion goes by itself when it's no longer true.

Groundroot doesn't merge records, because HubSpot can't undo a merge. Open both, and merge them in HubSpot if they are the same.

## Let Groundroot change close dates

This is off until an owner turns it on. It works only with HubSpot, connected with a key. For Salesforce, Attio, Pipedrive or another CRM, the page lists what it finds, and you change it there. Groundroot never changes anything in Salesforce, Attio or Pipedrive.

In HubSpot:

1. Open **Development**, then **Keys**, then **Service keys**, and press **Create service key**. Name it Groundroot changes.
2. Press **Add new scope** and tick exactly these two: `crm.objects.deals.read` and `crm.objects.deals.write`. Press **Update**.
3. Press **Create** and confirm. Open the key, press **Show**, then **Copy**.

In Groundroot, open **Clean-up**, press **Let Groundroot change close dates**, and enter the key and your password.

HubSpot's permission covers everything about a deal. Groundroot has its own rule and changes only the close date.

**Turn it off** at any time on the same page. Groundroot then forgets the key. Delete it in HubSpot too, because it keeps working there until you do. Disconnecting HubSpot, connecting it with another key, and restoring a backup turn it off as well.

## Change dates

1. Pick the deals, or none for all of them, and press **Set new dates**.
2. Type the new date for each, next to the old one. You can enter one date for all.
3. Press the button that says **Change** and how many deals. That is the approval. Up to 100 deals go in one batch.

The page then shows where each deal stands:

| It says | It means |
| --- | --- |
| Changed | The new date is in HubSpot. We looked again to be sure |
| Not changed | It was left alone, and the reason is next to it. For example, someone changed it in HubSpot meanwhile |
| Not sure | HubSpot stopped answering. Open the deal to see |

**Stop** keeps back whatever hasn't changed yet. **Undo** puts the exact old date back, for one deal or a whole batch. If someone changed the date after Groundroot did, it stays as they left it.

**If you use workflows in HubSpot:** one that starts when a close date changes starts for these changes too. Undo puts the date back, but not what the workflow did.

## Automations

An automation is one sentence: when something happens, do one small thing. **Test it** shows what it would have done in the last 30 days, and sends nothing. A new one is off until you turn it on.

| When | Then it can |
| --- | --- |
| A number is well above or below its usual level last week | Post to your team's chat, ask your team |
| A tool stops syncing | Post to your team's chat, write it down in the list of changes |
| A deal over an amount had no change for 60 days, or moves to a later month | Post to your team's chat, ask your team, start a follow-up email |
| A page you watch in Signals changes | Post to your team's chat, ask your team, write it down, start a battlecard |
| A weekly review is approved | Post to your team's chat |
| A new lead has waited too long for an answer, by the hours set under [Follow-ups](follow-ups.md) | Post to your team's chat |
| New leads come in that [nobody owns](follow-ups.md#new-leads-without-an-owner) | Post to your team's chat |
| A [competitor from your Brain](accounts.md#a-plan-for-a-deal-with-a-competitor) comes up on an open deal for the first time | Post to your team's chat, ask your team |
| A new question or new suggestions are waiting | Post to your team's chat |

- Each acts once for each event, and only on what happens after you turn it on. It checks every 15 minutes, so one started by a tool's data acts after the night's sync.
- Each acts 10 times a day at most. The rest is listed as left out.
- A draft it starts under Write is the outline of a recipe, made without AI, with your facts beside it. It never sends anything.
- Your team's chat is Slack or Microsoft Teams, whichever is connected. With both, each gets the note, unless you pick one.
- A note can also go to a Slack channel you pick, to the deal's owner, to one person or to everyone with a role, each as a direct message. That needs [a Slack app of your own](connect.md#notes-to-a-channel-or-a-person). If it isn't clear who the owner is here, nobody gets it, and the page says so.
- These notes have fixed wording. A deal's name is in one only if you choose that. Everyone in the channel sees it. While the [morning message](connect.md#one-morning-message) is on, these notes wait for it and become a count with a link, without a name.
- **What it did** shows each time, and why if it didn't work. A note that fails isn't sent again, so that nobody gets it twice.
- An automation can't change anything in your CRM, and can't set off another one.
