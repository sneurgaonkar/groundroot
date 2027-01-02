# Campaigns

Plan each campaign, get it ready, and see what it brought in.

## Plan one

1. Open **Campaigns** and press **Add a campaign**.
2. Give it a name and a channel. The goal, audience, budget, dates and owner can come later.
3. Open the campaign and make a **tagged link** for each place you share it. Pick the place, such as an email or a LinkedIn ad, and copy the link.
4. Go through the **launch list**. Start with ours or write your own.

The calendar shows every campaign with dates. On a phone it's a list.

Groundroot doesn't start or stop anything in your ad accounts. **Start**, **Pause** and **End** only record what you did there. Each is noted under "What changed", so that a number that moves can be read next to it.

## What it brought in

| Number | Where it comes from |
| --- | --- |
| Leads and qualified leads | Contacts in your CRM that carry the campaign's link tag |
| Spend | Your ad report, for campaigns with the same tag or name |
| Cost per qualified lead | Spend divided by qualified leads. Left out when there are none |

If something is missing, the page says what and why. Keep the link tag once the links are out, because it is what ties a lead to its campaign.

A campaign may have another name in your ad tool or CRM. Edit it and add that name under **Other names it goes by**. Spaces, dashes and capitals make no difference, and one name can't belong to two campaigns.

**Spending, not planned here** lists ad campaigns that spent money lately and have no plan. **Add** makes one, so you can give it a goal.

## The report, from ad to deal

Open a campaign and press **Open the full report**. Every campaign has one. Nobody has to set it up.

1. **Plan and result**: days, spend, leads and the cost of each lead. For a target, give the campaign a budget and a number under **Leads you plan**.
2. **From ad to deal**: how many people clicked, came to the page, left their details, had a meeting or a call, had a demo, got a deal and became a customer.
3. **No meeting yet**: people who came from the campaign and still wait, longest first, with the size of their company.
4. **Deals**: the ones that came from it, open and won.

How it counts:

- A person came from the campaign only if your CRM says so: their first contact carries one of the campaign's names. Someone who sends a form three times counts once.
- A deal came from it only if the company was new to your CRM with this campaign. If it was there before, the report says how many such deals it left out.
- A meeting or a call counts from the day the person came, if your calendar, your call tool or your CRM's activity has it. Without any of these, the report says that it can't know.
- A demo is a meeting, a call or a stage of a deal with "demo" in its name.
- Visits are all visits that started on the page your tagged link leads to, from anywhere.
- Your CRM doesn't tell us which form a contact sent, or what their job is. So the report names the campaign's forms without counting them, and shows no job titles.
- Money in another currency is left out of the sums, and the report says so.

## Check a list before you use it

Open a campaign and press **Check a list**. Upload a CSV file with a column for emails, up to 5,000 rows. Columns for name, company, website, job title, employees and industry help.

| Verdict | What it means |
| --- | --- |
| Go | Use the clean list, and not the file you uploaded |
| Fix | Some emails are missing or can't be right, some rows can't be read, some companies don't fit your ideal customer, or no CRM is connected |
| Stop | Nobody with a usable email is left, or more than half of the people had to be taken out |

Taken out, each with its reason: people who asked to be forgotten or opted out, your own team, customers, companies with an open deal, competitors, and anyone who is on the list twice. A company is recognized by the person's email, its website or its name.

- A customer has a deal that was won, or a subscription that runs. Groundroot reads this from your CRM and your billing tool, so a list is only as good as they are. The page says what it couldn't check.
- People who opted out come from your CRM, if it tells us, and from the results of a cold email campaign.
- Competitors and the ideal customer come from approved facts in the Brain.
- Rows with a missing or broken email, and companies that don't fit, stay on the list and are marked. You decide.

Nobody on the list becomes a contact. The file is encrypted and deleted one day after the upload, and only the counts stay. To use it later, upload it again, which also checks it again.

## Prepare a cold email

Groundroot writes and checks the emails, and your own sending tool sends them. Groundroot never sends an email itself.

1. Plan a campaign with the channel **Cold email**, open it and press **The emails**.
2. Say who it is for, why you write to them now and what they should do next. Enter who the emails are from and your postal address.
3. Write two to four emails, or let the AI write each one. The AI gets the same recipe as a cold email under Write, and is told what the earlier emails said. Press **Save the emails**.
4. Press **Check a list** and upload the people.
5. Once everything under **Before you get the files** is done, download both files: `people.csv` with one row for each person, and `emails.txt` with the emails and the steps for your tool.

There is no file while one of these is open:

| What is checked | What to do |
| --- | --- |
| A list was checked, and its file is still here | The file is deleted after one day. Upload the list again, which checks it again |
| Every email has its text, your postal address and a way to opt out | Fill in what is named |
| Every claim has a source in the Brain | Change the sentence, or get the fact approved |
| Legal, tax, medical and money topics are signed off | Read the sentences and sign off |

Each download looks up everyone again. Whoever opted out, became a customer or asked to be forgotten since the check isn't in the file.

To test two versions, press **Test a second version of email 1**. Each person gets A or B by chance, and the column `version` says which.

### Your sending tool

The columns are `email`, `firstName`, `lastName`, `companyName`, `jobTitle`, `senderName`, `postalAddress`, `optOut` and `version`. In the emails, a place such as `{{firstName}}` has the name of its column. This follows what the help pages of Instantly and lemlist ask for, as we read them on January 2, 2027: a CSV file in UTF-8, a column for the email, short headings without spaces or special characters, and places in two braces. We haven't loaded a file in either tool yet.

If someone has no first name, the file says "there", and for a company "your company".

### Load the results

Export the results from your sending tool and load them on the same page. The file needs a column for the email and one of these:

- a column named Event or Status, with words such as sent, bounced, replied or unsubscribed
- columns named Delivered, Bounced, Replied and Opted out, with yes, a count or a date

A column named Step says which email of the series it was, counted from 1. If you test two versions, keep the column `version`. The same file twice counts once.

Only a one-way fingerprint of each address is kept. Whoever opted out is taken off every list you check from now on. Tell your CRM too, because Groundroot doesn't write to it here. For those who replied and are in your CRM, the page and the report show whether a meeting, a call or a deal followed. "Sent" counts as delivered unless the email bounced, because most of these tools don't say more.

## See who came to an event

Open a campaign with the channel **Events and webinars** and press **Who came**. The event's day is the last day in the plan.

Load a CSV file at each step and say what everyone in it has in common: they were invited, signed up, came, or talked to you. It needs a column for emails, and may have 5,000 rows. Someone who is on two lists stays one person. If a list of sign-ups has a column named Attended with yes or no, it also says who came.

- **Before the event** you see whom to greet: people from customers and from companies with an open deal, with the person in your team who looks after them.
- **After the event** you see who still needs a follow-up: first those who talked to you, then those who came, then those who signed up and didn't come. Whoever had an email, a call or a meeting since is left out, as far as your CRM and calendar know.
- **Draft an email for them** makes a draft under Write, with the recipe for events or webinars. People who signed up and didn't come are never thanked for coming: a draft that does so is thrown away. Until a list says who came, nobody counts as missing.

The campaign's report shows the steps from the invitation to the deal. "Cost per meeting" is the budget in the plan, divided by the people who came and then had a meeting or a call, they or someone from their company. Deals count if a company that came got one after the event.

Nobody on these lists becomes a contact. They are deleted 60 days after the event, and an owner can change that to anything from 1 to 365 days. The numbers stay in the report.

## Note a change

Use **Note a change** for anything that could move your numbers, such as a new price page or a trade show.

## Who may do what

Owners and editors plan and change campaigns. Readers see them and their reports, without the names of contacts.
