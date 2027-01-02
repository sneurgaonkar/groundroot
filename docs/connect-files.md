# Use a file instead of a connection

HubSpot, Salesforce, Attio, Pipedrive, Intercom, Zendesk, Google Analytics and Google Search Console take a CSV file instead of a key. Another CRM, Ad spend, Links and rankings and Another product tool take a file, or a [Google Sheet that is read each night](connect.md#google-sheets). Email results, Another support tool and Another billing tool take only a file. Use a file or a sheet if you can't or don't want to make a key for a tool, or if a connection stops working. A file passes through no other company. You need to be an owner.

## Upload a file

1. Open **Connections**, find the tool, and choose to use a file.
2. Pick the kind of record, such as Contacts, and choose your file.
3. Check the match. Groundroot shows your columns and a few rows, and guesses which column is which. Correct what's wrong. It remembers your choices for next time.
4. Press **Import**. The rows load in the background, and you can leave the page.
5. Look at the list of rejected rows. It gives each row's number, the column and the reason.

For a CRM, import companies first, then contacts, then deals. Contacts and deals point to companies.

To add newer data, upload a new file the same way. A record that is already there is updated, not doubled. A record that isn't in the new file stays. Only [support tickets](#support-tickets-as-a-file) are different.

Add these columns if your CRM has them, and Groundroot uses them: the owner, the region and the renewal date of a company, the job title and owner of a contact and whether they unsubscribed, and for a deal why it was lost or won and the record IDs of its contacts, with a semicolon between them. A column that isn't in the file changes nothing. An empty cell empties what was there.

## What to export

**HubSpot.** Open the list of companies, contacts or deals, show all records, and press Export. Choose CSV and all properties, with associations. HubSpot often sends a zip: open it and upload the .csv file inside. HubSpot's own column names are matched for you. Record IDs are the same as in a connection, so you can change between the two and keep your history. Don't open the file in Excel first, because Excel shortens long IDs.

**Another CRM.** Export each kind of record with its record ID and the date it was created. The ID is required, because it tells Groundroot that a row is a record it already knows. An email address won't do, because people change theirs.

**Salesforce.** Upload it at **Salesforce**. If you already upload these files at **Another CRM**, go on there: when you [connect Salesforce](connect.md#salesforce), they move with all their history. You need two reports, one of accounts and one of opportunities. In **Reports**, press **New Report**, pick the type, and add these columns:

- Accounts: Account ID, Account Name, Website, Employees, Industry. Account Owner and Billing Country if you want them.
- Opportunities: Opportunity ID, Opportunity Name, Account ID, Opportunity Owner, Stage, Amount, Close Date, Created Date, Lead Source, Closed, Won. If your company uses several currencies, add Opportunity Currency.

Set the filters so that the report shows all records and all dates, and run it. Then open the menu beside **Edit**, press **Export**, choose **Details Only** and the format .csv. Salesforce explains [exporting](https://help.salesforce.com/s/articleView?id=sf.reports_export.htm&type=5). The headings are matched for you. Without the opportunity ID, the import stops, because a second upload would double every deal. An ID can have 15 or 18 characters, depending on [how you export](https://help.salesforce.com/s/articleView?id=000385066&type=1). At **Salesforce**, both are the same record.

**Attio.** Upload it at **Attio**. If you already upload these files at **Another CRM**, go on there: when you [connect Attio](connect.md#attio), they move with all their history. Open **Companies**, **People** or **Deals**, show the attributes you want as columns, and press **Import / Export**, **Export view as CSV**. Attio adds the column Record ID by itself, and the import needs it. Attio [writes the name of a linked company](https://attio.com/help/reference/imports-exports/exporting-lists-and-views) and not its ID, so people and deals from a file stand without their company. A connection knows it.

**Pipedrive.** Upload it at **Pipedrive**. If you already upload these files at **Another CRM**, go on there: when you [connect Pipedrive](connect.md#pipedrive), they move with all their history. Open the list view of deals, people or organizations, click the gear icon and choose the columns. Choose the **ID** too, and for deals and people also the ID of the organization, because the import needs it. Then press **...**, **Export filter results**, and choose CSV. Pipedrive explains [exporting](https://support.pipedrive.com/en/article/exporting-data-from-pipedrive).

**Google Analytics.** In Explore, make a free-form table with Date and Session default channel group as rows, and Sessions and Key events as values. Press Export data and choose CSV.

**Google Search Console.** Open Performance, choose the dates, and press Export, then Download CSV. Open the zip and upload the file with the dates.

**Meta Ads.** In Ads Manager, open **Campaigns** and pick the dates, at most 37 months. Press **Breakdown**, **By time**, **Day**, so that each day has a row of its own. Then press **Export** and choose CSV. Under **Ad spend**, press **Upload a file**, and at **Platform** choose **The whole file is from Meta Ads**. The headings that Meta writes are matched for you. A row that covers more than one day is turned down, because all of its spend would land on one day. The line with the totals of all campaigns is left out. "Results" isn't matched, because Meta fills it with whatever each campaign aims for, such as clicks. Choose the column **Leads** in Ads Manager if you want Meta's own number beside yours. Meta explains [exporting](https://www.facebook.com/business/help/205067636197240) and [the headings](https://www.facebook.com/business/help/393890194130036).

**LinkedIn Ads.** In Campaign Manager, open your ad account and press **Advertise**. Pick the dates and press **Export**. Choose **Ad set performance**, and at **Time breakdown** choose **Daily**. Under **Ad spend**, press **Upload a file**, and at **Platform** choose **The whole file is from LinkedIn Ads**. The lines about the report above the table can stay. LinkedIn counts its days in UTC, and the file keeps those days. A report by month or for all days at once is turned down, because all of its spend would land on one day. LinkedIn explains [exporting](https://www.linkedin.com/help/lms/answer/a441785/export-reports-in-campaign-manager).

**Links and rankings.** Tools such as Ahrefs, Semrush or Moz can export both. Search Console can export links too: open Links, then the pages under External links, and press Export. For links, pick **Links to your pages** and upload a file with one row for each page of yours: its address and how many other websites link to it. For rankings, pick **Rankings** and upload a file with the page, the search and its place. A date, clicks and views are used if they are there. Without a date, the file counts for the last whole week. Upload one a week, and the reports can say what moved. A new file with links replaces the numbers of the pages in it. Rows with an email or a long number in the search are rejected.

**Ad spend.** Export one row per day and campaign, with the cost. Exports from Google Ads and LinkedIn have no column that names the platform. At **Platform**, choose **The whole file is from…** and pick it, or choose Other and type a name. Groundroot fills it in next time, so check it when you upload a file from another platform. If one file holds several platforms, choose the column that names them. Groundroot also needs the name of the day column: if it isn't matched for you, pick it yourself.

**Email results.** Export the results of the emails you sent, with one row for each email: the day it was sent, its name, and how many people it went to. Add delivered or bounced, because every rate needs one of them. Clicks, replies, unsubscribes, spam marks and opens are used if they are there. Under **Email results**, press **Upload a file**, and at **Email tool** choose **The whole file is from…** and pick yours.

Pick columns that count people, not every click. Groundroot counts each person once for an email. If more people clicked than got the email, that number is left out and the import says so. Export the emails and not the people: a row with an email address as the name of the email is turned down.

| Tool | Are the headings matched for you? |
| --- | --- |
| Klaviyo | Yes, by the list in [its help](https://help.klaviyo.com/hc/en-us/articles/360054361092). Rows for text messages are left out |
| Kit | Yes, by the list in [its help](https://help.kit.com/en/articles/6158293). Its export has no bounces, so there are no rates |
| ActiveCampaign, Brevo, Campaign Monitor, Constant Contact | Maybe. Their help pages name the numbers, but not the exact headings in the file. Campaign Monitor's "Total clicks" counts every click, so don't pick it |
| Mailchimp, HubSpot, MailerLite and others | We couldn't confirm the headings. Check each column when you upload the first file |

What isn't matched you pick by hand once, and Groundroot remembers it. We have read those help pages, and haven't tried an export from a real account of any of these tools.

**Another billing tool.** Two files: one of your subscriptions and one of your invoices. Chargebee, Recurly and others can export both. Stripe can too, if you don't want to make a key.

- Subscriptions: an ID, the customer's ID, the amount without tax for all seats together, how often it is paid, the currency and the day it started. Add the customer's email, the product, the status, the renewal date and the end if you have them. If the file has no column for how often it is paid, pick Month, Quarter or Year for the whole file.
- Invoices: an ID, the customer's ID, the date, the amount **without tax** and the currency. Add the customer's email, what was paid and the status. Drafts and void invoices are left out.

Each time, export the whole list, canceled subscriptions too. A subscription that is only missing from the newest file goes on counting. The email is used to find the company in your CRM, and isn't kept. What a price was before your first upload isn't known, as [with Stripe](connect.md#stripe).

**Signups from another product tool.** One row for each person: an ID, when they signed up, and if you have them the email, when they did each setup step, when they first really used the product, and when they were last there. Connect it at **Another product tool**, then press **Set the steps** to name them and to say who doesn't count. If you change who doesn't count, that goes for the people in your newest file. Upload older files again if they should follow. While PostHog is connected, its events decide the steps.
If the export has the campaign's status and budget, add them too. A report by day shows what they are on the day you made it, so Groundroot notes them for the day of the upload, unless the report's newest day is more than eight days old. From one upload to the next, it sees which campaign was paused, started or given another budget, and the weekly review can name that. Upload at least once a week, or the review can't tell when it happened.

If Google Ads is connected with a key too, its spend comes from there. The file goes on bringing the other platforms, and nothing counts twice.

### Why Meta Ads has no key

We looked for a key that a company can make for its own ad account, without an app that Meta has to review. As of December 2026 there isn't one we could rely on:

- An app that hasn't been reviewed may read your own ad account, but Meta [calls that access](https://developers.facebook.com/documentation/ads-commerce/marketing-api/get-started/authorization) heavily limited and "for development only", not for running advertisers.
- A system user's token doesn't get around it. It needs [an app of your own business](https://developers.facebook.com/docs/business-management-apis/system-users/overview) that has gone through Meta's review and business verification.
- [Not every business has system users](https://www.facebook.com/business/help/503306463479099).

So Meta Ads comes in as a file. If Meta changes this, a connection like the others can follow.

### Why HubSpot's marketing emails come as a file

Your HubSpot key can read contacts, companies and deals. The results of marketing emails need another right. As of January 2027, HubSpot's [list of rights](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/scopes) has only `marketing-email` for this, and it can send emails too. Groundroot doesn't ask for a right to send. HubSpot's newer technical description also names `marketing.email.read`, which only reads. Before we use it, it has to be a box that a company can tick for its own key, and someone has to try it. The answers also hold the text of your emails, which we don't need.

### Support tickets as a file

Connect it at **Another support tool**, or at **Intercom** or **Zendesk** if it comes from there. Groundroot then shows on a company's page, and in meeting briefs, how many tickets are open, since when, and what they are about. **It never reads what someone wrote, not even a subject.**

| Column | Needed | Good to know |
| --- | --- | --- |
| Ticket ID | Yes | The number of the ticket |
| Opened on | Yes | |
| Status | Yes | Such as Open, Pending or Solved. A row with a word we don't know is left out, and the list of rejected rows names it |
| Closed on | No | |
| Priority | No | Only Urgent, Critical and the top of a list such as P1 count as urgent. High doesn't |
| Topic | No | The category, type or tag from your support tool. It counts if it is at most three words and comes in at least three tickets of the file, or is a common one such as Billing |
| Company's website, customer's email, company name | One of them | This finds the company. Of an email only the part behind the @ is kept until the import is done, and free addresses such as Gmail never match. A name has to be written as in your CRM |

- **Leave out the subject, description and comments** if your tool lets you choose. If they are in the file, they are emptied while it is read, before anything is stored. A column that we don't know keeps only single words and dates.
- **Export every open ticket each time,** and if you can the ones closed in the last year. A ticket that isn't in the newest file any more is taken out here, because we can't tell how it stands.
- After a week the company's page says that the file is old.

## What a file must look like

| Part | What works |
| --- | --- |
| File | CSV with commas, semicolons or tabs. Not an Excel workbook, zip or PDF |
| Size | Up to 90 MB, 100,000 rows and 1,000 columns. Split a larger file by date, and import the parts one after the other |
| First row | The column names. A few lines about the report above them are fine |
| Dates | 2027-03-01, 3/1/2027 or Mar 1, 2027, with or without a time. The month comes first. A date without a zone is read in your workspace's time zone |
| Amounts | 12400, 12,400.00 or $12,400.00. Without a currency, it is your workspace's |
| Yes or no | Yes, No, True, False, 1 or 0. For who doesn't want emails also Unsubscribed or Subscribed |

If a file has dates with the day first, such as 25/12/2026, or amounts such as 12.400,00, Groundroot imports nothing and tells you what to change. Guessing would put wrong numbers on your pages.

## Good to know

- **Several rows for one day add up.** An ads export often has one row per ad. Groundroot keeps one number per day, platform and campaign, so it adds those rows together. Lines of totals are left out.
- **The same record twice in one file counts once.** The last row wins.
- **Deals that are won or lost.** The Won and Closed columns decide. Without them, Groundroot reads the stage, such as "Closed won".
- **Deal history starts with your first file.** A file shows how a deal is today. Groundroot notes what changed from one upload to the next.
- **Columns you don't match are deleted** once the import is done. See [what is stored](privacy.md).
