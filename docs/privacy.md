# What is stored, where, and who touches it

Short of time? Read [the one-page version](privacy-one-page.md).

Groundroot runs in your own Cloudflare account. Its makers can't see your data, and the app sends them nothing: no usage numbers, no error reports.

**Right now, use it with the sample company only.** It isn't ready for real customer data.

Cloudflare keeps the two databases in one region, near where your team works if you said so during the install. **Settings, Health** says which. That's about speed. It's [no promise that data stays in a country](install.md#where-your-data-is-kept).

## What is stored

| What | Where | How long |
| --- | --- | --- |
| Accounts: name, email, role. Passwords only as a one-way hash | Main database (D1) | Until an owner removes the person |
| Two-step sign-in, for people who use it: the key they share with their authenticator app, and their backup codes. Both encrypted | Main database | Until they turn it off, an owner resets it, or the person is removed |
| Sign-ins that are still active. The browser and internet address are not saved | Main database | 7 days at most, or 24 hours without use |
| Workspace settings | Main database | Until you delete the install |
| Connected AI assistants: the web address and name of each program, who connected it, when, and when it was last used. Codes only as a one-way fingerprint | Main database | 30 days after it ends, or until the person is removed. Codes go a day after they run out. An export lists the assistants without the codes. They aren't in a backup |
| Personal keys for AI assistants: a name you choose, the last four characters, when it ends and when it was last used. The key itself only as a one-way fingerprint | Main database | 30 days after it ends, or until the person is removed. An export lists them without the fingerprint, and a restored backup brings none back |
| Activity log: who did what and when, as codes and IDs. No names or typed text. Nobody can edit it | Main database | Until you delete the install |
| Errors: a code, a page and a count. Never the text of a message | Main database | 90 days after it last happened |
| The sample company, all made up | Main database | Until an owner removes it |
| Keys of connected tools, and what you picked for them, such as a website or channel. Encrypted | Main database | Until you disconnect the tool |
| Clean-up: suggestions, and for each change the old and new date, who approved it and when. No names, only the records' IDs | Main database | Until you delete the connection's data. A suggestion about a contact goes when you forget that person |
| Suggested changes to the Brain: the suggested sentence, where the words behind it are, and who decided. Words from a call are not copied | Main database | Until you delete the call or the connection's data, or forget the person who said it |
| Automations, and when each one acted | Main database | Until someone removes the automation. With it go its last 30 versions, each with who made it, and who turned its notes off. What it did is kept for 90 days. A question it asked can hold a deal's name, and goes with the connection's data |
| What routines wrote, and what each run looked at | Main database | For 90 days, or for as long as you keep calls if that is shorter, or until someone removes the routine. It can hold names and words from calls. Owners and editors see it. What someone ran by hand is for that person alone, and isn't in an export. Forgetting a person deletes the results that quote them, and takes their name out of the rest |
| Notes of automations on their way out | Main database | The text, which names a deal or a company only if someone chose that, is deleted once the note is sent, refused or no longer wanted, and after 5 days at most. That there was one, and for which account or channel, is kept for 90 days |
| Later steps that wait for their day | Main database | Which deal or lead it is about, by ID, and the day. 90 days after it came |
| From a CRM: companies, contacts and deals, with the history of each deal. Contacts' emails are encrypted | Main database | Until you delete the connection's data |
| Who is involved in a deal: the contact, their job title and buying role from the CRM, and the role that someone in your team set. A guess from the job title is never saved | Main database | Until you delete the connection's data, or forget the person |
| From a CRM or a file: who in your team looks after a company or a contact, a contact's job title, the country or region of a company, when its contract starts and renews, and why a deal was lost or won, in the CRM's words. If someone is forgotten whose name stands in such words, the words are emptied for that record and stay empty | Main database | Until you delete the connection's data |
| From a CRM, only if an owner picks them: up to 20 fields of your own for companies and deals, each cut after 200 characters, and the names of these fields. If someone is forgotten whose name stands in one, it is emptied for that record and stays empty | Main database | Until an owner unticks the field, or you delete the connection's data |
| From a CRM or a file: that a contact doesn't want emails, and the day Groundroot first saw it | Main database | Until the CRM says otherwise, the contact is forgotten, or you delete the connection's data |
| Who is on which deal, with the buying role from the CRM, and the role that someone of your team set here | Main database | A link from the CRM goes when it is gone there. It also goes with the deal or the contact, or when the contact is forgotten |
| The same history put together, so that pages open faster: when each deal changed, its state, amount and close date. No names | Main database, in no backup or export | Made again after each change. It goes with the connection's data |
| From a CRM: the names of pipelines, stages, forms and the people in your team who own deals. An owner's email only as a one-way fingerprint | Main database | Until you delete the connection's data. A name that is gone in the CRM stays, marked as no longer in use, because old deals still show it |
| From a CRM, only the kinds that an owner picked: that an email, call, meeting, note or task took place, when, with whom, its title and how it ended | Main database | Until an owner unticks that kind, or you delete the connection's data. One that is deleted in the CRM goes within a week |
| From a CRM, only if an owner turns it on for that kind: what was written in notes, meetings, calls, and emails that belong to a deal. Plain text, 4,000 characters at most, without older emails and signatures as far as we can tell them apart | Main database, with a copy for the search in the search database | As many days as call transcripts: 180 after it took place, or the number you set. Sooner if an owner turns that kind off, the deal of an email is deleted, or you delete the connection's data |
| Follow-ups: that someone pressed Done or Later, when, and the ID of the deal, meeting, email or lead. No names | Main database | 120 days, or until that night if the deal, meeting, email or lead is deleted. For a lost deal under **Lost deals**: for as long as the deal is here |
| The rules for who could take a new lead: a name you give each, what it asks of a company, and the IDs of the people in your CRM who get these leads. Suggestions aren't kept | Main database | Until someone deletes the rule |
| Lists of companies to win: a name you give each, who looks after it, what it was made from, and the IDs of the companies on it. No people. A file that you upload for a list is read and not kept | Main database | Until someone deletes the list, or the company is gone from your CRM |
| News that companies on your lists published about themselves: what kind, the sentence word for word, its address and its day. Sentences that name a person are left out. Also when each website was visited, how that went, and fingerprints of what was read | Main database | News for a year, or until the company is gone from your CRM. The notes about visits until the company is on no list with news turned on |
| Which person here an owner of the workspace picked for a name in the CRM | Main database | Until someone changes it, the person is removed, or you delete the connection's data |
| Activity by week: counted fresh from the CRM's activity each time, for the person who looks. An owner gets team totals without names. Nothing extra is saved | Nowhere | Not kept |
| From Google: daily totals of visits, visitors, key actions, search clicks and views, also by device and for the 25 pages where most visits start. A page with an email in its address, and what follows a question mark, is never saved. Nothing about single visitors | Main database | Until you delete the connection's data |
| From Google Search Console or a file with rankings: the searches people typed most, by week, with your page, clicks, views and place. At most 4,000 rows a week. Never who typed them. A search with an email address or a number of six digits or more is left out before anything is saved. A name without either can't be told from other words, so it can be in there | Main database | 26 weeks, or until you delete the connection's data |
| From a file with links: how many other websites link to each of your pages, and the day of the file. Not which websites | Main database | Until you delete that file's data, or the page is gone from your website for 90 days |
| Page groups: their name, which pages, the launch day, your rule, what was decided, by whom and when. And what Google's index says about each of their pages | Main database | Until an owner deletes the group. What Google says goes with the Search Console connection's data |
| The AI's wording of what to do with an article, with the numbers and searches it was made from | Main database | Until the night after the article no longer needs it |
| From Google Ads: spend, clicks and leads for each day by campaign, and for the 25 keywords, search terms and landing pages with the most spend. A search term with an email address or a phone number is never saved | Main database | Until you delete the connection's data |
| From a calendar: the title, start time and guests of meetings with someone from outside your company. Guests only as one-way fingerprints of their emails. Never descriptions, places or links. A calendar file isn't kept | Main database | Until you delete the connection's data. A coming meeting goes when it's canceled or its calendar isn't shared any more |
| The addresses of the calendars you picked, encrypted with the key | Main database | Until you disconnect the tool |
| Meeting briefs: the AI's summary and questions with IDs in place of facts, names and quotes, and which records were used. The page reads the rest fresh each time | Main database | 30 days after the meeting. Sooner if the meeting or a record it used is deleted |
| Write-ups of calls: the AI's own sentences, and where in the transcript the words for each stand. Not the customer's words again | Main database | As long as the words of that call. Sooner if someone it quotes is forgotten |
| Promises from calls: that someone ticked one off, when, and the ID of the line. No words | Main database | Until the words of that call are deleted |
| Calls from Fireflies, Fathom, Zoom, Granola or your own files: title, day, company, who spoke and what they said. Emails of guests are only used to find the company, and not saved with the call | Main database | The words: 180 days after the call, or the number of days you set. That the call took place stays, until you delete it |
| From Slack channels that an owner picked: single sentences about a feature, a competitor or a buyer's question, with the channel, the time, a link, and if the author keeps the product facts or sells. The author only as a one-way fingerprint, and as the account here if they have one. Never the rest of a message, direct messages or files | Main database | 90 days. Sooner when the message is deleted in Slack (that night if it is from the last week, else the next Monday), the channel isn't picked any more, the person is forgotten, or you delete the connection's data |
| From a support tool or a file of one: for each ticket its number, the company, the day it was opened and closed, whether it is open, whether it is urgent, and a topic from the tool's own list of categories. Never what someone wrote, not even a subject, and not who wrote it | Main database | Until it is gone in the tool or from your newest file, or you delete the connection's data |
| From PostHog or a file of another product tool: when each person signed up, did each setup step, first used the product and was last there. The person only as one-way fingerprints of the ID and the email, and the contact and company in your CRM with the same email. Never what else they do | Main database | Until you delete the connection's data. Sooner when they are deleted in PostHog or forgotten here |
| From PostHog, only if an owner turns on daily totals: how often each event happened on each day, and how many different people did it. Two numbers for each event and day, with nothing about who, and no page addresses. An event whose name may hold someone's email or phone number is counted with "All others" | Main database | Until an owner turns them off or deletes the connection's data |
| From Stripe or a file of another billing tool: for each subscription the customer's ID there, the company in your CRM, the plan, what it costs each month, its state and its dates. For each month what it brought, and for each invoice the amount without tax and what was paid. The customer's email is used once to find the company, and isn't saved. An email in place of an ID becomes a one-way fingerprint. Never cards, bank details, addresses, phone numbers or the lines of an invoice | Main database | Until you delete the connection's data. A subscription or an invoice that is gone in Stripe goes here too |
| Who doesn't count as a signup: domains as you typed them, and testers as one-way fingerprints of their emails | Main database | Until an owner changes the list |
| Uploaded transcripts, as they came. Encrypted | Your file storage (R2) | As long as the words of that call |
| Uploaded CSV files, encrypted. Columns you don't match are deleted as soon as the import is done. The matched ones stay, so that a sync can read them again | Your file storage (R2) | The newest import of each tool, until the next one or until you disconnect. One upload that was never imported can wait beside it, until the next upload |
| A list of contacts that someone checked for a campaign, encrypted. Nobody on it becomes a contact | Your file storage (R2) | One day, or until someone deletes it. The counts stay with the campaign |
| The emails of a cold email campaign, as you wrote them | Main database | Until you delete the campaign |
| What happened to each email of a cold email campaign, from the file of your sending tool: delivered, bounced, replied or opted out, with the day and a one-way fingerprint of the address. Not the address, the name or what someone wrote | Main database | Until you delete the campaign or forget the person |
| The people on the lists of an event: name and email, both encrypted, a one-way fingerprint of the email, their company and contact record if your CRM knows them, and whether they were invited, signed up, came and talked to you | Main database | 60 days after the event, or as many as an owner sets, from 1 to 365. Counted from the newest list if that is later |
| The numbers of an event after its people are deleted. No names | Main database | Until you delete the campaign, or load a new list |
| Who opted out of your emails, as a one-way fingerprint, so that they stay off later lists | Main database | Until you forget the person. The list of forgotten people then keeps them off |
| Copies of what customers said on calls, for the word search in Ask and Voices | Search database (D1) | Until the call is deleted. The copy goes the next time someone searches, or that night. It is never shown on its own |
| Quotes from calls, with a one-line summary that the AI wrote, a theme, the kind of job the speaker said they have, and what kind of company it was. Names of people in them become [name] | Main database | Until the call is deleted. A quote marked safe to use stays when the transcript expires |
| For the search by meaning, if your install has it: a list of numbers for each quote and customer line, and its ID. No text, name or company | Search index (Vectorize), and the IDs in the search database | Until the line or quote is deleted. If the index doesn't answer at that moment, that night |
| Chats in Ask: each question and answer, with any customer quotes in it, and what was looked up for it | Main database | Until 90 days after the last question in that chat, or the number of days an owner sets. Sooner if you delete the chat, or when your account is removed. An answer keeps its quotes when a transcript expires. It goes when the call it quotes is deleted or the person is forgotten |
| Answers you save in Ask, with your question and any customer quotes in them | Main database | Until you delete them. They stay when a transcript expires. They go when the call they quote is deleted, or an owner removes your account or forgets the person they quote |
| Weekly reviews: their numbers, wording and reasons, and which quotes and deals they point to. The quotes and names are not copied into them | Main database | Until you delete the install. A quote is gone from every review once its call or person is deleted |
| Leadership summaries: their numbers as they were that day, the names of the campaign and the source that stood out, and what an owner wrote | Main database | Until you delete the install. A person's name goes when you forget that person |
| The last copy of each report: totals, and the names of stages, channels, pages, ad campaigns, emails, keywords and search terms. No person, company or deal | Main database | Until the next sync or refresh. It goes at once when you remove a tool's data or forget a person |
| Private links to a review or a leadership summary: a one-way hash, and when it ends. Never the link itself | Main database | Until what it opens is deleted. A link opens for 14 days at most |
| For each use of the AI: the time, the model, how much text went in and out, the cost and the result. Never the text | Main database | Until you delete the install |
| The brain: facts, with who may hear them and the line to say, documents and questions, with every earlier version and where each fact comes from | Main database | Until you delete the install. A retired fact stays in the history |
| Ad campaigns from Google Ads or your ad spend file: the name, status and budget of each, for the day of each sync or upload | Main database | Until you delete the connection's data |
| Results of the emails you sent, from a file: the name and the day of each email, the tool, and how many people got it, clicked, replied, left or opened it. Never who, and never the text | Main database | Until you delete the connection's data |
| Campaigns: plans, budgets, other names, forms, tagged links and launch lists that you type in. A campaign's report is counted each time you open it, and not saved | Main database | Until you delete them |
| Files in the library under Write: the text, what it is for, who added it and who approved it. Keys and personal data that we recognize are refused before anything is saved | Main database | Until the author or an owner deletes them. Forgetting a person takes their name out |
| Topics under Write: the title, the brief, who writes it, the due day, and the search or the buyer's question it came from. A dropped one stays, with a one-way fingerprint, so the idea doesn't come back | Main database | Until someone deletes them. Forgetting a person takes their name out |
| A person's voice profile: how they write, words they avoid, and the stories they typed. No page shows what is in it to anyone else, and an owner can't open it either. Others see that a name can be picked. The export leaves its text out, and says that a profile exists | Main database | Until that person deletes it, or their account is removed. Forgetting someone else takes their name out |
| Comments of the quality check on a draft, with the words they are about, and who answered them. And who signed off a draft, and when | Main database | Until the draft is deleted, or the next check replaces them |
| Pages you watch: the address and the last text of each. The text isn't encrypted, because the page is public | Main database, and your file storage (R2) | Until you stop watching the page |
| What changed on those pages: the changed lines, and the AI's one line about them | Main database | Until you stop watching the page |
| Suggested links on your own website: both addresses, the sentence, the words, and who decided. When each page was looked at | Main database | A suggestion nobody decided about goes when it no longer fits its page. The others stay until you delete everything |
| Questions your buyers ask, that you type in for AI models, and who added each | Main database | Until you delete the question |
| What AI models answered, once a month, with the pages they cite, the companies they name and the sentences about you that a person looked at | Main database | Until you delete the question, or the data of that connection |
| Companies you hid from the list of active ones | Main database | 30 days |
| Files you gave to build the Brain. Encrypted | Your file storage (R2) | Until they were read, and one day at most. The facts and their quotes stay |
| Weekly backups, encrypted | Your file storage (R2) | The newest eight are kept |
| An export you asked for, encrypted while it waits | Your file storage (R2) | One day. It is also deleted when you forget someone |
| The list of forgotten people: one-way fingerprints of an email and of a tool's own record ID. Nobody can read a name or email out of it | Main database | Until you delete everything |
| App logs: time, page, result, duration and IDs | Cloudflare's logs in your account | A few days, set by Cloudflare |

To stop guessing of passwords and codes, tries are counted by a one-way fingerprint, not by a name or address. The activity log uses a fingerprint too.

Backups and saved keys are encrypted with your `ENCRYPTION_SECRET`. The rest of the database is protected by Cloudflare's own encryption, and anyone with access to your Cloudflare account can read it.

## Who touches it

| Company | What it sees |
| --- | --- |
| Cloudflare | Everything, because the app and its data run there |
| GitHub | Your copy of the code and its settings. No passwords, keys or company data |

When you let Groundroot read your website and help docs for the Brain, it opens up to 50 pages of the one and 80 of the other, like any visitor. Each website sees a request from "Groundroot", and nothing about you or your company. The text of those pages then goes to the AI described below. If AI is off, nothing is opened.

If you leave **Also look at what others say** on, Groundroot also searches the web, up to twelve times. The searches go through Cloudflare to Linkup, a search company. They hold your product's name, the kind of product and the names of competitors, all taken from public pages. Nothing from your files, your CRM or your calls is ever in them. Groundroot then opens up to three pages for each search, and those websites see the same kind of request.

Each night, Groundroot reads your own website's public list of its pages (its sitemap) and up to 100 of those pages, so that reports can tell which articles are old or short. It keeps each page's address, title, dates and number of words, and not its text. Pages whose address has an email in it are left out. It does this only if an approved fact named `company.website` or your Search Console choice says which website is yours.

If you follow a page group, Groundroot asks Google Search Console each night about up to 500 of its pages. Google sees the addresses, which are public, and nothing else.

When an owner or editor looks for internal links, and once a month after that, up to 200 of those pages are opened again. Only the suggested sentences are kept.

Pages you watch under Signals are opened once a day, and when you press "Check now". Each website sees the same kind of request from "Groundroot", and nothing about you. We read its rules for automated visits first, and leave the page alone if it says no.

An owner can turn on news for a list of companies. Then, about once a week, Groundroot opens the website that your CRM has for each of them: the first page, the lists of news and of jobs, and a few pages below those. It opens up to 100 pages a night for all companies together. If a careers page leads to the job board Lever, the company's jobs there are read too. These websites see "Groundroot" and nothing about you, and pages that ask programs not to visit are left alone.

Each tool you connect adds one or two more. Before you connect, the app shows the same list for that tool.

| If you connect | It sees |
| --- | --- |
| HubSpot, Salesforce, Attio, Pipedrive, Google, Fireflies, Fathom, Zoom or Granola, with a key | It has the data already. It sees that Groundroot asks for it |
| HubSpot, if an owner lets Clean-up change close dates | The new date of each deal that someone approved |
| Google Sheets, with a key | The same. Whoever holds the key can read every spreadsheet that was shared with it, all tabs included. Groundroot asks for the one tab an owner picked. All its cells arrive, and the columns nobody matched are deleted right after. The copy of the last reading stays in your file storage, encrypted, until the next one or until you disconnect |
| Google Calendar, with a key | The same. Whoever holds the key can read every calendar that was shared with it, descriptions included. Groundroot asks for titles, times and guests only |
| Outlook calendar, with published links | Microsoft has the data already, and sees that Groundroot asks for it. It sends the whole calendar, and Groundroot keeps titles, times and guests only. Whoever has a link can read that calendar in full |
| OpenAI, Anthropic or Perplexity, once an owner switches it on | The questions on your list, once a month, and that they came with your key. No name of your company, no data and no instruction goes with them. OpenAI and Perplexity are asked not to store them. What else they keep is in your agreement with them |
| A calendar file you upload | Only Cloudflare |
| Slack or Microsoft Teams, with a webhook address | Only the notes that Groundroot posts: about problems, approved weekly reviews if an owner turns that on, and those of your automations. A review's note has no customer's name, quote or deal in it. An automation's note names a deal only if you choose that. The morning message, if an owner turns it on, holds counts, page titles and links, and no names. Groundroot can read nothing there |
| Slack channels, with the token of an app you make | That Groundroot reads the channels you picked, and one fixed notice in each. If an automation writes to a person, also that note, and the email of the account here whose owner gets it, to find them. It has the messages already. The token could read every channel the app is in, so invite it only where you want it |
| PostHog, with your personal key | That Groundroot asks who signed up and when, and with daily totals on, how often each event happened. It has the events already |
| Stripe, with a restricted key | That Groundroot asks for customers, subscriptions, invoices and prices. It has them already |
| Google BigQuery, with the key of a service account | Which columns of which tables Groundroot reads. It has the data already. If an owner turns on [the daily copy](connect.md#copy-to-your-bigquery), also Groundroot's own tables, in your company's project there |
| A CSV file, a list for a campaign or a transcript you upload | Only Cloudflare. It goes straight to your own account |

No other company stands in between. Groundroot only reads with a key, and an address from Slack or Teams can only post to one channel. There are four exceptions: the notice in a Slack channel that is read, the notes of automations to a teammate that you pick, the second HubSpot key that [Clean-up](clean-up.md) needs to change close dates, and the key of its own that the daily copy to your BigQuery needs. Groundroot also has its own short list of what it may ask for, and refuses everything else. What it holds of a key is encrypted: for Google, that is the service account's address and its private key, and nothing else from the file.

## What the AI sees

Nineteen things use AI on Cloudflare. Seven only when you start them: what you type into the box under Automations, a question you type or pick as an example under Ask, facts from your website, your help docs and your files under Brain, your own names, suggested when you pick a website for Search Console, a draft under Write, the check of a draft, and the write-up of a call. Twelve work by themselves: each routine that someone turned on under Automations, and each night, wording why an article needs something, reading new calls, comparing them with your facts, and looking for what may have to change in the Brain; once a week, the wording of the weekly review; once a month, the wording of the leadership summary; each evening while a calendar is connected and Accounts is on, the briefs for tomorrow's meetings; one line about what changed on a page you watch; once an owner turned it on for a list, which sentences on the websites of its companies are news; comparing what AI models say about you with your facts; and, once somebody has looked for internal links, your own public pages every four weeks. If your install has the search by meaning, a model also turns lines from calls into numbers for it. The questions marked "No AI" don't use it. To stop the reading of calls, switch both Voices and Brain off under Settings, or the AI as a whole.

| Step | What is sent |
| --- | --- |
| Understanding your question | Your question, today's date, and how your weeks and fiscal year run. In a chat, also your last four questions, what was looked up for them, and the words of those answers without their numbers, facts and quotes |
| Writing the answer | Your question, and only what was looked up for it: numbers with their names, approved facts, up to five customer quotes per search with the company's name, the names and stages of a company's deals, and entries from your list of changes. If an owner copies what was written in the CRM, also up to five short parts of it, with the kind, the company and the day. A part with an email address, a link or a phone number, or a text with an order to an AI, is left out |
| Filling in an automation from your own words | What you typed into the box. Nothing of your data |
| A routine, choosing what to look up | Its instruction, when it runs, what it may look at, today's date, and how your weeks and fiscal year run |
| A routine, writing its result | Its instruction, and only what was looked up for it, as for an answer under Ask. What was written in your CRM stays out |
| Writing a meeting brief | The company's name, its deal's stage, value and dates, its size, the last call's date, and up to three customer quotes. Not who is coming, and not the meeting's title |
| Writing up a call | All lines of that call, each marked as the customer's or yours, and the deal's stage with the other stages it could move to. Not who spoke, the company's or the deal's name, or its value. A line with an email address, a link, a phone number or an order to an AI is left out. Names that people say out loud go along |
| Building the Brain | The text of the pages and files you chose, the names of facts you already have, and public pages of others about you and your competitors. Files go in whole, so leave out what the AI shouldn't see |
| Finding out what to search for | The text of your website's home page, and its address |
| Writing a draft | What you typed for it, the recipe, approved facts, quotes marked safe to use with the company's name, and what the recipe asks for: numbers with their names, a campaign with its dates and budget, and entries from your list of changes. If you start from an answer in Ask, its approved facts go along, and those of its quotes that are marked safe to use. A fact that is for your team only never does If you start from a topic, its title and brief go along. If you pick a person's voice, how they write and their approved stories go along, without their name. A sentence that repeats a note for your team is taken out first |
| Writing an email of a cold email campaign | The same as for a draft, with what you typed about the campaign and the earlier emails of the series. Nobody on the list |
| Writing an email for a group after an event | The same as for a draft, with what you typed and the name and day of the event. Nobody on the lists |
| Checking a draft | The text of the draft, without emails, phone numbers, card and account numbers, and without sentences that repeat a note for your team. For the doubtful buyer, also your approved public facts about buyers and personas |
| Saying what changed on a watched page | The changed lines, with each number replaced by a stand-in. Not the page's address |
| Finding news about a company on a list | The company's name, and sentences from its public website that could be news. No sentence with a link, a contact detail or the name of someone in your CRM |
| Wording why an article needs something | The article's title or address, what to do with it, its numbers, the search it is seen for and the address of a page of yours that does better. Public pages only, and no search with contact details |
| Suggesting your own names | The text of your website's home page, and its address |
| Wording the weekly review | The names of the numbers that moved, how far, and in which channel, campaign or segment, the titles of changes you logged at that time, and the name, status and budget of an ad campaign that changed then. No customer's name, quote or deal, unless you wrote a name into a campaign or a change |
| Wording the leadership summary | The names and values of the numbers in it, and the names of the campaign and the source that stood out. No customer's name, quote or deal, unless you wrote a name into a campaign. Not what you wrote yourself |
| Reading new calls | What both sides said on each new call, once, in pieces. Only calls where someone confirmed that people agreed. Lines with an email, a phone number or a link are left out. No title, company or speaker's name goes with it |
| Comparing calls with your facts | Your approved facts, and up to 200 quotes of the last 30 days, without the company |
| Looking for what may have to change in the Brain | What both sides said on new calls, each line with "customer", "sales", "team" or "product" in place of the speaker. Lines with an email, a phone number or a link are left out. Also the changes you logged, the names of new stages, pipelines and forms, new lines on your own web pages, and your facts and drafts, internal ones too. No company and no speaker's name goes with it |
| Comparing what AI models say about you | Your approved public facts, and the sentences about your company from those answers. Sentences with a link or a contact detail are left out |
| Internal links | Titles of your own public pages, and sentences from them |
| Search by meaning | Each quote and customer line once, and the words you search for |

Never sent: emails and phone numbers from your contacts, the names of contacts, keys, calls that nobody confirmed the agreement for, or data that your role can't see. If someone says a person's name on a call, that name is sent with the line, and the AI points at it so that code can take it out of the quote.

The AI runs on Cloudflare's own service, Workers AI, in your Cloudflare account. It uses open models that were made by DeepSeek, OpenAI and Google, but Cloudflare runs them, and your text doesn't go to any of them. Cloudflare [says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) that it doesn't use this content to train AI models, doesn't share it with other customers, and processes it only as long as it takes to answer. It may keep counts, such as the time and the number of tokens, without the content.

Groundroot keeps what you ask under Ask, and the answers, as a chat, so that you can go on with it later. Each chat belongs to the person who asked: nobody else can open it in Groundroot, and an owner can't either. Whoever can open your Cloudflare account can read the database, and so the chats too. You can delete a chat at any time, and it is deleted by itself 90 days after its last question. An owner can change that under **Settings, Chats with Ask**, from 7 to 730 days. If you press "Stop", the page stops waiting, but the answer can still end up in the chat. A draft under Write is kept from the start, until someone deletes it.

To switch the AI off, see [Ask](ask.md#the-spending-limit).

### Your own assistant

An owner can let people connect an assistant of their own, such as Claude or Cursor. It's off until then. The company behind that assistant, such as Anthropic, then sees everything the person asks it for: numbers, approved facts, customer quotes with the company's name, a company's deals, logged changes, reports, campaigns with their goals and results, changes on watched pages that someone shared, the approved weekly review and, for owners and editors, what a meeting brief says without its guests. The person's own agreement with that company applies, not Cloudflare's.

Never sent: contact records, emails and phone numbers, what was written in your CRM, whole transcripts, drafts, keys, or data that the person's role can't see. Names of people that we know are taken out of a quote when it is made. One that we missed, or that stands in an older quote, is sent with it. Forgetting a person here doesn't reach what an assistant has already read.

When someone connects an assistant, Groundroot reads what that program says about itself at its web address, such as claude.ai. It sends nothing about you or your company there.

Groundroot doesn't keep what an assistant asks. [Your own AI assistant](assistant.md) says how to turn it on and off.

## Delete it

- **One person's account:** an owner removes them under People. Their ID stays in the activity log, without a name.
- **A connected tool:** disconnect it under Connections. That deletes its key here. Also delete the key where you made it, because it keeps working until then: in HubSpot, in Salesforce, in Attio, in Pipedrive, in Google Cloud, in Fireflies, in Fathom, in Zoom, in Granola, in your Slack app, in Teams, in Outlook, or at the AI company. [Connect your tools](connect.md#disconnect-and-delete) says where.
- **One call:** open it on the Voices page and delete it, with everything taken from it. [Bring in your calls](calls.md#delete-one-call) says what goes.
- **The sample company:** an owner removes it in Settings. Drafts you wrote from it under Write stay, because they are your own work. Their claims are marked then, because the made-up facts behind them are gone.
- **A chat in Ask:** delete it under "Your chats" on the Ask page. Its questions and answers go. An answer you saved from it stays until you delete that too.
- **A saved answer:** delete it on the Ask page. Only the person who saved it can see it. Removing a person deletes theirs too.
- **A draft under Write:** open it and press "Delete draft". That deletes its earlier versions too. A draft that repeats a customer's words goes when you delete the call or forget the person.
- **A file in the library:** its author or an owner opens it and presses "Delete".
- **A topic under Write:** press "Delete" beside it. Its draft stays.
- **Your voice profile:** open **Write, Your voice** and press "Delete my profile". Drafts in your voice stay, and so does what they tell. They can't be marked ready while they tell a story of yours.
- **One customer or lead:** see [Forget a person](#forget-a-person).
- **Everything:** see [Delete everything](#delete-everything).

After something is deleted, it can still be in backups you downloaded, in older backups in your storage, and for up to 30 days in Cloudflare's undo.

### Take it with you

An owner can make an export under **Settings, Your data**. It is a .zip file that opens without Groundroot: each table as a spreadsheet file, the brain as Markdown, the uploaded CSV files that are still stored, and the last text of the pages you watch. The words of your calls are in a table, and so is what was written in your CRM, if you copy that. Emails are readable in it, because it's your company's own data. Left out: passwords, sign-ins, two-step sign-in, keys, one-way fingerprints, and what belongs to one person in Ask: their chats and saved answers. A cell that a spreadsheet could run as a formula gets a `'` in front. The transcript files themselves aren't in it.

### Forget a person

Someone who signed up without an email can't be found by it, because Groundroot has only a fingerprint of their ID. Delete them in PostHog, and they go here with the next sync if they signed up in the last 26 weeks. An older signup stays as a fingerprint, without a name or an address, until you delete the data of the connection.

An owner types an email, a full name or both, sees what was found, and confirms. This is what happens to each kind of data:

| What | What happens | Why |
| --- | --- | --- |
| Their contact records, from every tool | Deleted | |
| What they said on calls, and quotes from it | Deleted, also from both kinds of search, at once | |
| Stored transcript files of those calls | Deleted | They hold their words |
| Questions and answers in Ask, saved or in a chat, suggested facts, sources of facts and reasons that quote them | Deleted as a whole | They make no sense without the quote, or say it again in other words |
| Their full name, email and copied words in any other text: the names of chats, facts, documents, earlier versions, decisions, changes, calls, deals, company names | Replaced by "[removed]" | The rest of the text is your company's own |
| A fact or document whose short name is the person's name | Deleted | It is about them |
| Their rows in uploaded files and in checked lists | Deleted. | |
| Their rows on the lists of events | Deleted | The numbers of an event that was already over stay, without names |
| Searches with their full name in them | Deleted, and the same search doesn't come back with the next sync | |
| Watched pages that name them | The saved text is deleted. In noted changes the name is replaced. A page whose address is their name is taken off the list | |
| Exports that are waiting | Deleted | |
| Emails, calls, meetings, notes and tasks from a CRM that are linked to them | Deleted | |
| What was written in a CRM | Every text that names them is deleted as a whole, and doesn't come back. If that CRM knows them as a contact, all other texts from it go too, with the answers in Ask that quote any. The next sync brings the texts again without those of activity they took part in | An email can have several people in it, and Groundroot keeps only one with it. So any text could be theirs |
| Someone in your team who owns deals in the CRM | Their name and the fingerprint of their email are removed for good. Their deals and activity stay, with "Name removed" as the owner | They are your business with a company |
| Sentences from Slack that they wrote, or that name them | Deleted, with the suggestions and questions that stand on them | |
| Meetings | Kept, without them as a guest | The time and company are your own calendar |
| Write-ups of calls that quote them | Deleted | A new one can be made from what is left |
| Meeting briefs that used their contact record or a quote of theirs | Deleted | A new one can be made without them |
| Their leads | Kept as a number: no record ID, no company, and the day in place of the exact time | Past totals don't change, and nothing leads to the person |
| Saved weeks and other totals | Kept unchanged | They hold only numbers |
| Deals and companies | Kept. If one was named after them, its name is taken out for good | They are your business with a company |
| Activity log | Kept. It says that an owner forgot someone, and never whom | Nobody can change it |

From then on, syncs and uploads leave them out. That works by the list of fingerprints, so it knows their email and their record in a tool, and not their name.

What it can't do:

- A **first name alone** stays, because we can't tell whose it is. A misspelled name stays too.
- **Everyone with the same full name** loses it in texts. Their own contact records stay.
- **A few of their words** inside someone else's longer text stay. From eight words in a row it counts as a copy.
- A **new deal, company or call** that names them can come in later. Look them up again by name.
- **Activity from a CRM** is recognized by the contacts it is linked to. If the title of a new one names them and isn't linked to them, the name comes in. The same is true for a new note or email that names them and isn't linked to them. Look them up again by name.
- A page of **your own website** that names them comes back in the list of your pages when it is read again, about every four weeks. Take the name off the website first.
- A **new search** that holds their name in other words, such as with a city, can come in with a later sync. Look them up again by name.
- A **watched page** that still names them is read again the next morning. Stop watching it if you don't want that.
- **News about a company** comes from its public website. We leave out sentences that name a person, but a name that we don't recognize as one can come in with a later visit. Dismiss it, or turn news off for the list.
- An **uploaded transcript** often holds only names, so a new one that they speak in can come in later. Calls from a recorder are recognized by the email.
- **Quotes whose transcript was deleted** no longer say who spoke. The page tells you how many there are, so you can read them.
- Someone who **signs in to Groundroot** has to be removed under People first.

What still holds them:

| Where | Until when |
| --- | --- |
| Your weekly backups | About eight weeks, until newer ones have replaced them |
| Cloudflare's undo for the databases | 30 days, or 7 on the free plan |
| Backups and exports that someone downloaded | Until you delete them |
| The copy in your BigQuery, if you have one | Until the next copy, which starts at once. Then Google keeps the old version for 2 days, and its support can bring it back for 7 more |
| What your analysts copied from there, or an old copy you kept after turning it off | Until you delete them there |
| The connected tool itself | Until you delete them there |

[Putting back an older backup](restore.md#people-you-had-forgotten) brings them back.

### Delete everything

Under **Settings, Your data**, an owner types the company's name, their password and a code. Every account, record, file, backup, search entry and saved key goes, and access to the connected tools is ended where the tool allows it. The page names the ones you have to end yourself. Everyone is out from the first second. The rest takes a few minutes, continues by itself if it stops, and until it's done nobody can set Groundroot up again.

What stays:

- The **activity log**, because nobody can change or delete its rows. It holds codes, IDs and times, and no names.
- **Cloudflare's undo** for the databases, for 30 days, or 7 on the free plan.
- **Downloaded** backups and exports.
- **The copy in your BigQuery**, if Google refuses to delete it or Groundroot has no key to it any more. The page says so. If it was deleted, Google can still bring it back for up to 9 days.
- **Groundroot itself**, empty. The [runbook](runbook.md#i-want-to-stop-using-groundroot) says how to delete that too.

## Your duties

Groundroot is a tool, and your company decides what goes in. Privacy and call recording laws apply to you, not to the makers of this app. It was planned for US companies. It isn't built for patient data. Ask your own lawyer.
