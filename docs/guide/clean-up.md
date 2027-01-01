# Clean up your CRM

Clean-up finds deals, contacts and companies in your CRM that need a look, so your pipeline numbers are closer to the truth. If an owner allows it, it can also change close dates in HubSpot for you, and put them back.

## What you can do with it

- Find open deals with a close date that has passed.
- See deals with no change for 60 days.
- Spot contacts or companies that are in your CRM twice.
- Give many deals a new close date in one go, and undo it.
- Get a note in Slack or Teams when a large deal goes quiet.

## Do it

Owners and editors can use this page. Readers don't see it.

### Work through the list

1. Open **Clean-up**. Groundroot looks every morning. Press **Look again now** to look at once.
2. Open a record in your CRM and fix it there. Then press **I fixed it**.
3. If nothing is wrong, press **It's fine**. It comes back only if the record changes.

### Change close dates from here

This is off until an owner turns it on. It works only with HubSpot, connected with a key. In Salesforce, Attio, Pipedrive or another CRM, Groundroot changes nothing: it lists what it finds, and you change it there.

1. An owner presses **Let Groundroot change close dates**. They follow the steps to make a second key in HubSpot, paste it, enter their password and press **Turn on**.
2. Tick the deals you want and press **Set new dates for** them. Tick none to take all of them in that part.
3. Enter a new date for each deal, or one date for all of them.
4. Press the button that says **Change** and how many deals. This is the approval. Nothing happens in HubSpot before it.
5. Look under **Changes made**. To go back, press **Undo this change** or **Undo all**, then **Put the old dates back**.

### Add an automation

1. Under **Automations**, press **Add an automation**.
2. Pick **When** something happens, and **Then** what to do. Press **Add it, switched off**.
3. Press **Test it** to see what it would have done in the last 30 days. The test sends nothing.
4. Turn on the switch.

## Good to know

- Groundroot changes only the close date. It never merges records, because HubSpot can't undo a merge.
- A deal that someone changed meanwhile is skipped. Undo also leaves a date alone if someone changed it after Groundroot did.
- **Not sure** means that HubSpot stopped answering. Open the deal and look.
- Up to 100 deals go in one batch. **Stop what hasn't changed yet** keeps back the rest.
- If a workflow in HubSpot starts when a close date changes, it starts for these changes too. Undo doesn't take back what the workflow did.
- After an owner presses **Turn it off**, you can't undo earlier changes until it is on again. Delete the key in HubSpot too.
- An automation can post to Slack or Teams, ask your team a question, note a change or start a draft. It can't change your CRM. It acts at most 10 times a day.
- Such a note names a deal only if you tick that. Everyone in the channel sees it.
- Clean-up uses no AI.

## More

- [Clean-up in detail](../clean-up.md)
- [Connect your tools](connections.md)
- [See your numbers](numbers.md)
