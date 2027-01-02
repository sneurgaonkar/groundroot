# Connect Pipedrive

Your organizations, people and deals come in each night, with the history of every deal. Groundroot uses the API token of one Pipedrive user. Setting it up takes a Pipedrive admin about 15 minutes. It works on every plan.

## What you can do with it

- See leads, qualified leads, pipeline and won revenue
- See what moved your pipeline, and which close dates slipped
- See when your team last met or called a customer, if you let it note calls and meetings
- Keep the history from files that you uploaded before

## Before you start

- You need to be an **owner** in Groundroot and an **admin** in Pipedrive.
- **A token can do all that its user can.** Pipedrive has none that only reads. Groundroot itself only reads, but a stolen token would open everything that the user may see and change. So make a user for Groundroot with few rights.
- **The extra user takes a seat** on your plan, and Pipedrive charges for it.
- **Each user has only one token.** If someone makes a new one, the old one stops at once, in Groundroot and in every other tool that uses it. A user made for Groundroot keeps them apart.

If you don't want to pay for one more seat, use the token of someone who is there already, but not an admin's. Then start at step 2.

## Do it

### 1. Make a user with few rights

1. In Pipedrive, open **Manage users**, then **Permission sets**.
2. Press **+ Permission set** and make two: one for **Global** and one for **Deals**. Name both Groundroot.
3. In the global set, tick **See other users' data** and **Access their own API token**.
4. In both, untick everything that adds, edits, deletes, imports or exports.
5. Add a user with an email address of your own. Give it those two sets and no admin rights.

On smaller plans you can't make sets of your own. Then give the user the regular ones. They can add and change more, so guard the token all the better.

The user has to see all records. What is set to **Item owner** stays hidden from it. Look under **Manage users**, **Visibility groups**.

### 2. Copy its token

1. Sign in to Pipedrive as that user.
2. Click the name at the top right, then **Personal preferences** and **API**.
3. Copy the token that is there. Make a new one only if no other tool uses this user.

### 3. Connect it here

1. In Groundroot, open **Connections** and press **Connect** beside Pipedrive.
2. Paste the address of your Pipedrive from the browser. It looks like https://harborlane.pipedrive.com.
3. Paste the token and press **Connect**.

### 4. Give it what Pipedrive has no place for

Some things have no fixed place in Pipedrive. Groundroot looks for custom fields with these names, in this order. Small and capital letters count the same.

| For | It looks for | Type |
| --- | --- | --- |
| The source of a person | Lead source, Source, Original source | Single option, multiple options or text |
| The day a person was qualified | Qualified on, Qualified date, Date qualified, Qualified at | Date |
| The campaign of a person | Campaign, UTM campaign | Single option, multiple options or text |
| The source of a deal | Deal source, Lead source, Source, Original source, and else Pipedrive's own channel | Single option, multiple options or text |
| The segment of an organization | Segment, Customer segment, and else Pipedrive's own industry | Single option, multiple options or text |
| The website of an organization | Website, Domain, Web site, if Pipedrive's own website is empty | Text |
| The region of an organization | Region, Territory, Sales region, and else the country of its address | Single option, multiple options or text |
| The start of a contract | Contract start, Contract start date, Contract starts on, Customer since | Date |
| The day a contract renews | Renewal date, Renewal, Renews on, Contract end, Contract end date | Date |
| The reason a deal was won | Won reason, Win reason, Closed won reason, Reason won. Why it was lost has a place of its own | Single option, multiple options or text |

If a source, a campaign or the qualified day is missing, **Connections** says which numbers stay empty because of it. To add one, click your name in Pipedrive, then **Personal preferences**, **Data fields**. Or rename the one you have. Then press **Sync now**.

## How Groundroot reads your deals

- **Won and lost:** in Pipedrive, a deal that is won stays in the stage it was in. Groundroot shows two more stages after your last one, **Won** and **Lost**. A deal that is opened again goes back to its stage.
- **Leads:** each person counts as a lead on the day they were added. What stands only in Pipedrive's Leads Inbox counts through its person.
- **People from a file:** people who were imported into Pipedrive from a file all count on the day of the import. Pipedrive doesn't say who came that way.
- **Archived deals** count too.

## When you used files before

- **Files or a Google Sheet under Another CRM:** press **Connect** at Pipedrive. If the records there come from this Pipedrive, Groundroot moves them to Pipedrive with all their history. It no longer reads the sheet then. Don't delete them first.
- It knows them by the ID and the name together, because other tools count their records 1, 2, 3 as well.
- If records of another tool are among them, both stay, and Pipedrive counts.

## If something is in the way

- **The user has no page called API.** The box **Access their own API token** isn't ticked in its global permission set.
- **The token doesn't belong to this address.** Someone who works in two companies has another token in each. Copy the address and the token from the same one.
- **The numbers look too low.** The user sees only some records, and Pipedrive doesn't tell us that. Sign in as that user and compare the number of deals with what an admin sees.
- **The first sync stops partway.** Pipedrive lets all your tools together ask only so much in a day, and the past of each deal is one question. With a few thousand deals on a small plan, the first sync takes some nights. Each one goes on where the last one stopped. After that, only deals that changed are asked for.

## Good to know

- **Groundroot changes nothing in Pipedrive.** [Clean-up](clean-up.md) lists what it finds, and you fix it in Pipedrive.
- Pipedrive sends more with each record than Groundroot needs, such as phone numbers and notes of activities. The rest is dropped at once.
- A lunch counts as a meeting. A type of activity that your company made itself counts as a task.
- A meeting with the outcome No-show, Rescheduled or Cancelled doesn't count as one that took place.
- Emails and notes don't come in. Pipedrive has no list of all emails, and a note is nothing but its text. That is why [Follow-ups](accounts.md) can't work with Pipedrive.
- To end it for good, press **Disconnect** here. Then sign in as the user and make a new token, or switch the user off. Both stop every other tool that uses it.

## More

- [Connect your tools](connections.md)
- [Use a file instead](../connect-files.md)
- [Who sees your data](../privacy.md)
