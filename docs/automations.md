# Automations

An automation is one sentence: when something happens, maybe only under some conditions, do one to three small things. An example: *when a deal of $10,000 or more has had no contact for 14 days, send its owner a direct message in Slack. Then, 7 days later, if it's still true, tell #sales.*

Owners and editors make them, under **Automations**. Everyone sees there which ones write to them, and can turn those off for themselves. This page uses no AI.

## Start with a ready-made one

Each opens with everything filled in. You pick the channel, and you can change all of it.

| Ready-made | Who hears of it | It needs |
| --- | --- | --- |
| Large deals gone quiet | The deal's owner, and a channel a week later | Emails, calls and meetings from your CRM |
| Close date has passed | The deal's owner | Deals |
| No next meeting | The deal's owner | Emails, calls and meetings from your CRM |
| Large deal moves forward, moves back, is won or is lost | A channel | Deals with their stages |
| New lead waits too long | The lead's owner, and a channel a day later | Leads, and emails, calls and meetings |
| New leads nobody owns | A channel, with how many and a [link to them](follow-ups.md#new-leads-without-an-owner) | Leads, and a CRM that names owners |
| Competitor on an open deal | The deal's owner, with a link to the [plan for it](accounts.md#a-plan-for-a-deal-with-a-competitor) | A competitor in your Brain, and calls or texts from your CRM |
| Guest didn't come | Whoever held the meeting | Meetings with their outcome |
| Customer's email waits | The owner | Emails from your CRM |
| Ad spend over plan | A channel | A campaign with a budget, and ad costs |
| Campaign without leads | A channel | A running campaign, and leads that name their campaign |
| Number far from usual | A channel | The numbers of eight weeks |
| Weekly list of quiet deals | Each owner gets their own, on Mondays at 9 | Emails, calls and meetings from your CRM |

How long an email or a new lead may wait is set under [Follow-ups](follow-ups.md). If your CRM doesn't say who was in contact with whom, the ones that need it find nothing, and the page says so.

## Build your own

- **When:** pick what happens. Some ask for days, or for a day and a time.
- **Only if:** up to five conditions, such as the stage, the owner, the amount or the source. Two of the same kind mean "either of them". Everything else has to be true together. An amount is in your workspace's currency, and a deal in another one doesn't count as large enough.
- **Then:** up to three steps. Send a note, ask the team a question, start a draft, or write a line in the list of changes. The last step can wait some days. Groundroot looks again then, and does nothing if it is no longer true: someone wrote, a meeting is booked, or the deal is closed.
- **The wording** of a note is yours. Groundroot fills in `{what}`, `{deal}`, `{company}`, `{amount}`, `{stage}` and `{link}`.

New leads without an owner are told by the hour: one note says how many came, once the hour is over, and never who. A competitor is told once for each deal. The note doesn't say which competitor, and names the deal and the company only if you tick that.

The sentence above the form always says what it will do. A new automation is off until you turn it on, and it acts only on what becomes true from that day on.

## Who gets a note

- **Your team's chat:** the channel in Slack or Microsoft Teams where Groundroot's other notes go.
- **A channel, the owner, one person, or everyone with a role:** with [a Slack app of your own](connect.md#notes-to-a-channel-or-a-person). Only full members of your own Slack get a direct message. A channel that another company shares gets none. This is checked right before each note.

If it isn't clear who the owner is here, nobody gets the note, and the page says so. Names of deals and companies stay out until someone ticks that, and the form says who will see them.

## So that nobody gets too many

- Several notes for the same person or channel become one message, and at least an hour lies between two.
- Nothing goes out before 9, after 5 or on a weekend, unless the automation says otherwise.
- A person gets at most 5 of these messages a day, and a channel at most 10. The rest comes the next working day.
- Each note says which automation it is from, with a link to turn it off for yourself.
- While the [morning message](connect.md#one-morning-message) is on, notes for your team's chat wait for it and become a count with a link, without a name. Notes to a channel or person you picked go out during the day.

## Test it

**Test it** shows what it would have done in the last 30 days: the exact text, and who would have got it or why nobody would. Nothing is sent or saved. The sample company counts in a test, and never otherwise.

A test can't know whether a later step would still have been true, so it shows that step each time.

## Earlier versions, and files

Each change keeps the version before it. **Earlier versions** brings one back. The last 30 are kept.

**Download** gives you the automation as `SKILL.md`, a text file that a person can read. **Load a file** opens one in the form. Nothing is saved until you press the button, and it is off until you turn it on.

- Channels, people, and the names of your stages, pipelines, owners, sources and industries are not in the file. You pick them again after loading.
- The automation's name and your own wording are in it. Read them before you share the file.
- A file can only say what the form can. One with a step or a line that Groundroot doesn't know isn't loaded, so a file can't bring code.

## Good to know

- Each acts once for each event. It looks every 15 minutes. What needs your CRM's emails and meetings is looked for once an hour, and changes only after a sync.
- A later step waits until your CRM has been read after its day. If that doesn't happen within three days, the step is left out.
- A note that fails isn't sent again, because it may have arrived. Only when Slack says that it is busy, the note goes out a little later.
- An automation sends at most 100 notes a day, and asks, drafts or writes down at most 10 things. The rest is listed as left out.
- Turning one off also drops what still waited. After a day when Groundroot didn't run, it catches up on three days at most.
- An automation can't change anything in your CRM, can't write to a customer, and can't set off another one.
- Automations made before January 2027 go on as they were, with their fixed wording and 10 notes a day. Once you change one, it follows the rules on this page.
