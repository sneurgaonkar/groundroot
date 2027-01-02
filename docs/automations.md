# Automations

There are two kinds. A **rule** always does the same small things, without AI. A **routine** follows an instruction you wrote: the AI looks something up and writes about it.

A rule is one sentence: when something happens, maybe only under some conditions, do one to three small things. An example: *when a deal of $10,000 or more has had no contact for 14 days, send its owner a direct message in Slack. Then, 7 days later, if it's still true, tell #sales.*

Owners and editors make them, under **Automations**. Everyone sees there which ones write to them, and can turn those off for themselves.

## Say it in your own words

Write what should happen, and when. For example: *When a deal over $10,000 has been quiet for 14 days, tell its owner.* The form opens filled in, as a rule or a routine. You check the sentence, save it and turn it on.

- The AI only sorts your words into the fields. Each number, time and name is then looked up in what you typed, and each channel, person, stage, pipeline, owner, source and tool on your real lists. What isn't there stays empty, and the page asks for it.
- If it isn't clear when it starts or who should hear of it, you get a question, with sentences you can add.
- Names of deals and companies stay off until you tick that yourself.
- The AI gets the text you typed, and nothing of your data. Without AI, build it by hand as below.

## Start with a ready-made one

Each opens with everything filled in, and you can change all of it.

| Ready-made | Who hears of it | It needs |
| --- | --- | --- |
| Large deals gone quiet | The deal's owner, and your team's chat a week later | Emails, calls and meetings from your CRM |
| Close date has passed | The deal's owner | Deals |
| No next meeting | The deal's owner | Emails, calls and meetings from your CRM |
| Large deal moves forward, moves back, is won or is lost | Your team's chat | Deals with their stages |
| New lead waits too long | The lead's owner, and your team's chat a day later | Leads, and emails, calls and meetings |
| New leads nobody owns | Your team's chat, with how many and a [link to them](follow-ups.md#new-leads-without-an-owner) | Leads, and a CRM that names owners |
| Competitor on an open deal | The deal's owner, with a link to the [plan for it](accounts.md#a-plan-for-a-deal-with-a-competitor) | A competitor in your Brain, and calls or texts from your CRM |
| Guest didn't come | Whoever held the meeting | Meetings with their outcome |
| Customer's email waits | The owner | Emails from your CRM |
| Ad spend over plan | Your team's chat | A campaign with a budget, and ad costs |
| Campaign without leads | Your team's chat | A running campaign, and leads that name their campaign |
| Number far from usual | Your team's chat | The numbers of eight weeks |
| Weekly list of quiet deals | Each owner gets their own, on Mondays at 9 | Emails, calls and meetings from your CRM |

How long an email or a new lead may wait is set under [Follow-ups](follow-ups.md). If your CRM doesn't say who was in contact with whom, the ones that need it find nothing, and the page says so.

## Build your own

- **When:** pick what happens. Some ask for days, or for a day and a time.
- **Only if:** up to five conditions, such as the stage, the owner, the amount or the source. Two of the same kind mean "either of them". Everything else has to be true together. An amount is in your workspace's currency, and a deal in another one doesn't count as large enough.
- **Then:** up to three steps. Send a note, ask the team a question, start a draft, or write a line in the list of changes. The last step can wait some days. Groundroot looks again then, and does nothing if it is no longer true: someone wrote, a meeting is booked, or the deal is closed.
- **The wording** of a note is yours. Groundroot fills in `{what}`, `{deal}`, `{company}`, `{amount}`, `{stage}` and `{link}`.

New leads without an owner are told by the hour: one note says how many came, once the hour is over, and never who. A competitor is told once for each deal. The note doesn't say which competitor, and names the deal and the company only if you tick that.

The sentence above the form always says what it will do. A new automation is off until you turn it on, and it acts only on what becomes true from that day on.

## Routines

A routine is for what a rule can't do: read, compare and write. **Write a routine** opens its form.

- **Instruction:** in your own words, such as *write what moved in our pipeline last week*. From the box above, it is exactly what you typed.
- **When:** on certain days at a set time, after a tool was read, or after something happened, with the same conditions as a rule.
- **What it may look at:** numbers, pipeline, what customers said on calls, approved facts, one company at a time, campaigns. You tick them. It looks at nothing else.
- **Where the result goes:** as a draft on this page for owners and editors, or as a note to any place below.
- **Most it may cost in a day:** $0.50 unless you change it. It also counts toward the [limit for all AI](security-rules.md). When one is used up, the routine doesn't run, and the page says so.

Numbers come from Groundroot and not from the AI, and each sentence passes the same checks as an answer under **Ask**. If the AI's text doesn't pass, you get the plain lines instead. If nothing is found, nobody gets a note.

**Run once now** works before you turn it on. Only you see the result, and nothing is sent. Each run says what it looked at and about what it cost.

A routine belongs to whoever made or last changed it, and sees what their role sees. If that person leaves or becomes a reader, it stops until someone else opens and saves it. What goes to a reader is looked up with a reader's rights. What goes to a channel is not, so think of who is in it.

## Who gets a note

- **Your team's chat:** the channel in Slack or Microsoft Teams where Groundroot's other notes go.
- **The owner, one person, or everyone with a role:** with [a Slack app of your own](connect.md#notes-to-a-person). Only full members of your own Slack get a direct message. This is checked right before each note. Other channels can't be picked, because a guest could be in one.

If it isn't clear who the owner is here, nobody gets the note, and the page says so. Names of deals and companies stay out until someone ticks that, and the form says who will see them.

## So that nobody gets too many

- Several notes for the same person or chat become one message, and at least an hour lies between two.
- Nothing goes out before 9, after 5 or on a weekend, unless the automation says otherwise.
- A person gets at most 5 of these messages a day, and a chat at most 10. The rest comes the next working day.
- Each note says which automation it is from, with a link to turn it off for yourself.
- While the [morning message](connect.md#one-morning-message) is on, notes for your team's chat wait for it and become a count with a link, without a name. Notes to a person go out during the day.

## Test it

**Test it** shows what it would have done in the last 30 days: the exact text, and who would have got it or why nobody would. Nothing is sent or saved. The sample company counts in a test, and never otherwise.

A test can't know whether a later step would still have been true, so it shows that step each time.

## Earlier versions, and files

Each change keeps the version before it. **Earlier versions** brings one back. The last 30 are kept.

**Download** gives you the automation as `SKILL.md`, a text file that a person can read. **Load a file** opens one in the form. Nothing is saved until you press the button, and it is off until you turn it on.

- Channels, people, and the names of your stages, pipelines, owners, sources and industries are not in the file. You pick them again after loading.
- The automation's name, your own wording and a routine's instruction are in it, word for word. Read them before you share the file.
- A file can only say what the form can. One with a step or a line that Groundroot doesn't know isn't loaded, so a file can't bring code.

## Good to know

- A routine starts within 15 minutes of its time, and at most 5 run in one go. One that is more than 12 hours late is left out. Results are kept for 90 days, or for as long as you keep calls if that is shorter. A note of a routine holds no link, no mention and no address.
- Each acts once for each event. It looks every 15 minutes. What needs your CRM's emails and meetings is looked for once an hour, and changes only after a sync.
- A later step waits until your CRM has been read after its day. If that doesn't happen within three days, the step is left out.
- A note that fails isn't sent again, because it may have arrived. Only when Slack says that it is busy, the note goes out a little later.
- An automation sends at most 100 notes a day, and asks, drafts or writes down at most 10 things. The rest is listed as left out.
- Turning one off also drops what still waited. After a day when Groundroot didn't run, it catches up on three days at most.
- An automation can't change anything in your CRM, can't write to a customer, and can't set off another one.
- Automations made before January 2027 go on as they were, with their fixed wording and 10 notes a day. Once you change one, it follows the rules on this page.
