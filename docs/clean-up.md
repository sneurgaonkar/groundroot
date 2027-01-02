# Clean-up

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

These have a page of their own since January 2027. [More about automations](automations.md)
