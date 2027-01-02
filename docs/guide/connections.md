# Connect your tools

Connect a tool once, and its numbers reach everyone in your workspace each night. Groundroot reads from your tools. It doesn't change them, unless an owner allows one kind of fix in [Clean-up](clean-up.md).

## What you can do with it

- See leads, pipeline and website visits in one place
- Put ad spend next to the leads in your CRM
- Hear what customers say, from calls you already record
- Get a brief before tomorrow's meetings
- Get a note in Slack or Microsoft Teams when a tool stops updating

## Do it

You need to be an owner. Editors can look at the page. Readers don't see it.

### Connect with a key

1. Open **Connections** and find the tool. Start with your CRM.
2. Press **Connect**. The window lists the steps to make a key in that tool.
3. Paste the key and press **Connect**. For Google, choose the key file instead.
4. If it asks, pick your website, ad account, calendars or channels.

### Use a file

1. Press **Upload a file**, or **Use a file instead**.
2. Choose a CSV file and press **Continue**.
3. Check which column is which, then press **Import**.

### Read a Google Sheet

1. At a tool that takes a file, press **Read a Google Sheet**.
2. Choose the key file from Google, as the window explains.
3. Share the sheet with the address you see, as a Viewer. Paste the address of the sheet.
4. Pick the tab, check the columns, and press **Save and load**.

It is read again every night.

### Stop

1. Press **Manage** at the tool, then **Disconnect**.
2. Choose **Keep it** to keep what came in so far, or **Delete it** to remove it for everyone.
3. Delete the key in the tool too. It works there until you do.

## The tools

| Tool | What it brings | How |
| --- | --- | --- |
| HubSpot | Leads, qualified leads, pipeline, won revenue, deal history | Key or file |
| [Salesforce](salesforce.md) | Leads, qualified leads, pipeline, won revenue, deal history | Key or file |
| [Attio](attio.md) | Leads, qualified leads, pipeline, won revenue, deal history | Key or file |
| [Pipedrive](pipedrive.md) | Leads, qualified leads, pipeline, won revenue, deal history | Key or file |
| Another CRM | Leads, qualified leads, pipeline, won revenue | File or Google Sheet |
| Google BigQuery | Companies, contacts and deals from tables you name | Key |
| Google Analytics | Visits and key actions by channel | Key or file |
| Google Search Console | Search clicks and views, by page and search | Key or file |
| Links and rankings | Who links to your pages, and places in search | File or Google Sheet |
| Google Ads | Spend, clicks and conversions by campaign | Key |
| Ad spend | Spend, clicks and leads from any ad platform | File or Google Sheet |
| Email results | Delivered, clicks, replies and unsubscribes of your emails | File |
| Fireflies, Fathom, Zoom, Granola | Call transcripts | Key |
| Google Calendar | Meetings with people outside your company | Key or calendar file |
| Outlook calendar | The same as Google Calendar | Link or calendar file |
| Slack | Nothing. It gets notes about problems | Address |
| Microsoft Teams | The same as Slack | Address |
| Slack channels | Sentences about your product, from channels you pick. It can also send notes to a channel or a person | Key |
| PostHog | Signups, setup steps and who came back | Key |
| Another product tool | The same | File or Google Sheet |
| Intercom | How many tickets a company has open, how old and about what. Never the text | Key or file |
| Zendesk | The same as Intercom | Key or file |
| Another support tool | The same | File |
| Stripe | Monthly revenue, and what you billed | Key |
| Another billing tool | The same | File |
| OpenAI, Anthropic, Perplexity | What their AI answers to your buyers' questions | Key |

## Good to know

- **See what a tool shares** before you connect: open **What it brings, and who sees it**.
- Keys are encrypted and never shown again.
- For call transcripts, an owner first confirms under **Settings**, **Calls** that everyone on your calls knows and agrees.
- OpenAI, Anthropic and Perplexity charge you per question. Nothing is asked until an owner switches it on under **Signals**, **AI answers**.
- Files don't update by themselves. A Google Sheet does, each night.
- **Late** means nothing new came in when it should have. Press **Sync now**.
- An owner can choose how often a tool syncs and what of a CRM counts, under **Manage**, **Sync settings**. [The steps for each tool](../connect.md) say how.
- We haven't tried Stripe or Google Ads with a real account yet, nor Google Sheets with a real sheet.

## More

- [The steps for each tool](../connect.md)
- [What a file must look like](../connect-files.md)
- [See your numbers](numbers.md)
