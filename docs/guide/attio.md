# Connect Attio

Your companies, people and deals come in each night, with the history of every deal. Groundroot uses an access token that can only read. An Attio admin makes it once, in about five minutes. It works on every plan.

## What you can do with it

- See leads, qualified leads, pipeline and won revenue
- See what moved your pipeline, and which close dates slipped
- See when your team last met or called a customer, if you let it note calls and meetings
- Keep the history from files that you uploaded before

## Before you start

- You need to be an **owner** in Groundroot and an **admin** in Attio.
- **Deals have to be switched on in Attio.** They are off in a new workspace. In **Workspace settings**, open **Objects** and switch **Deals** on.
- Without deals, connect it all the same. Companies and leads come in, and the page says what stays empty. Deals that you keep in a list in Attio can't be read.

## Do it

### 1. Make the token

1. In Attio, click the name of your workspace, then **Workspace settings**.
2. Open **Developers** and press **New access token**. Name it Groundroot.
3. Under **Scopes**, set these to **Read**, and leave everything else empty.

| Scope | What it is for |
| --- | --- |
| Records | Companies, people and deals. Needed |
| Object configuration | The names of your attributes and stages. Needed |
| User management | Who owns a deal |
| Meetings | That a meeting took place, if you want that |
| Tasks | That a task was done, if you want that |
| Activity configuration, Activity records | That a call took place, if you want that. Set both |

Groundroot refuses a token that could also change something. You can change the scopes later, and the token stays the same.

### 2. Connect it here

1. In Attio, save the token and click it to copy it.
2. In Groundroot, open **Connections** and press **Connect** beside Attio.
3. Paste the token and press **Connect**.

### 3. Give it what Attio has no place for

In Attio, each company adds its own attributes. So there is no fixed place for a close date or a source. Groundroot looks for attributes with these names, in this order. Small and capital letters count the same.

| For | It looks for | Type |
| --- | --- | --- |
| The close date of a deal | Close date, Expected close date, Estimated close date, Target close date | Date |
| The source of a deal | Deal source, Lead source, Source, Original source | Select, text or status |
| The source of a person | Lead source, Source, Original source | Select, text or status |
| The day a person was qualified | Qualified on, Qualified date, Date qualified, Qualified at | Date |
| The campaign of a person | Campaign, UTM campaign | Select, text or status |
| The segment of a company | Segment, Industry, and else Attio's own Categories | Select, text or status |
| The size of a company | Employees, Number of employees, Employee count | Number |
| The owner of a company | Owner, Account owner, Company owner, Account manager | User |
| The region of a company | Region, Territory, Sales region, and else the country of its location | Select, text or status |
| The start of a contract | Contract start, Contract start date, Contract starts on, Customer since | Date |
| The day a contract renews | Renewal date, Renewal, Renews on, Contract end, Contract end date | Date |
| The owner of a person | Owner, Contact owner, Person owner | User |
| The people who want no emails | Opted out, Email opt out, Opted out of email, Unsubscribed, Do not email | Checkbox |
| The reason a deal was lost | Lost reason, Loss reason, Closed lost reason, Reason lost, Close reason | Select, text or status |
| The reason a deal was won | Won reason, Win reason, Closed won reason, Reason won, Close reason | Select, text or status |

If one is missing, **Connections** says which numbers stay empty because of it. Add it in Attio, or rename the one you have, and press **Sync now**.

## How Groundroot reads your stages

Attio doesn't say which stages are the end. So their names have to: **Won** and **Lost**, as Attio calls them at first. Names such as "Closed won" work too. If no name says it, and exactly one stage celebrates in Attio, that one counts as won.

## When you used files before

- **Files or a Google Sheet under Another CRM:** press **Connect** at Attio. If every record there comes from this Attio, Groundroot moves them to Attio with all their history. It no longer reads the sheet then. Don't delete them first.
- If records of another tool are among them, both stay, and Attio counts.
- It knows them by the record ID, a long one with dashes. A file without it can't be moved.

## If something is in the way

- **The token isn't allowed to read something.** The message names the scope. Click the three dots next to the token, then **Edit**, set it to **Read**, and try again.
- **It says that the token could change things.** Set each scope to **Read** or to none.
- **There are fewer leads than people in Attio.** Attio adds people by itself from connected mailboxes and calendars. They wrote to someone, and that doesn't make them a lead, so they don't count as one.
- **Won deals stand on the wrong day.** A deal counts on the day it was moved to its stage. If it came into Attio already closed, it counts on its close date.

## Good to know

- **Groundroot changes nothing in Attio.** [Clean-up](clean-up.md) lists what it finds, and you fix it in Attio.
- Everyone with the token can read every record in Attio, also in your own objects. Treat it like a password.
- Attio sends all attributes of a record each time. Groundroot keeps what it needs and drops the rest at once.
- When you merge two people or companies, Attio makes a new record. It counts from the day it was made, and the two old ones leave.
- Emails and notes don't come in. Attio opens its list of emails only to programs it has let in, and a note is nothing but its text. That is why [Follow-ups](accounts.md) can't work with Attio.
- To end it for good, press **Disconnect** here. Then delete the token in Attio.

## More

- [Connect your tools](connections.md)
- [Use a file instead](../connect-files.md)
- [Who sees your data](../privacy.md)
