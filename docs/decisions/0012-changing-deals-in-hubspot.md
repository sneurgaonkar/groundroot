# 12. Groundroot changes one thing in HubSpot: a deal's close date

**Decided:** December 2026. **Costly to undo:** no. A wider rule would be.

**Clean-up suggests a lot and changes little.** It looks for deals that went quiet, close dates that have passed or are missing, stages that went back, records that are there twice, and missing websites. Only the close date of an open deal can be changed from here. Everything else links to the record in HubSpot, and a person fixes it there.

**Why only that.** Every change has to be undone exactly. A date can be put back as it was. The others can't:

- HubSpot can't undo a merge.
- A new stage can start workflows, emails and tasks in HubSpot.
- A new website can make HubSpot fill in other fields by itself.

**The person types the new date.** Groundroot has no way to know it, so it suggests none.

**A second key.** Changes need a HubSpot service key of their own, with the right to change deals. An owner adds it with their password, and it is off until then. HubSpot has no right for one field only, so that key could change anything about a deal. The limit to the close date is in our code. The key that reads stays as it was and can't change anything. Each is encrypted for its own place, so the reading code can't open the second one.

**One file can write.** `src/cleanup/hubspot.ts` holds the address, the fields and the only function that sends a change. That function takes no record, field or value. It takes the ID of a batch and finds the rest in the database, where all of this must be true at that moment:

- a person approved it, less than an hour ago, and still is an owner or editor
- changes are on, and HubSpot is connected with a key
- it is a deal, a close date and a real time, and the batch has 100 or fewer

The short list for connectors, `src/connectors/allowed.ts`, still holds reads only. A test tries to get past each of these, and another reads all the code to show that nothing else can send a change.

**In this order:** read the deal, leave it alone if the date isn't the one the person saw, save the exact old value, send, and read again. If a run stops anywhere, the next one looks at HubSpot first and goes on from what it finds.

**Undo** writes the saved old value back, by the same steps. If someone changed the date after us, it stays as they left it, and the page says so.

**What we accept.** HubSpot can't change a value "only if it is still the old one". Someone who saves the same deal in the moment between our read and our write, usually well under a second, is overwritten. HubSpot keeps both in the deal's history. And a workflow in HubSpot that starts when a close date changes will start for ours too, and undo can't take back what it did. The guide says so.

**Automations never write to a CRM.** They post to Slack, ask a question or note a change. What one does is nothing that another one looks for, so they can't set each other off.
