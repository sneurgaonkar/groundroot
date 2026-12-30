# What is stored, where, and who touches it

Groundroot runs in your own Cloudflare account. Its makers can't see your data, and the app sends them nothing: no usage numbers, no error reports.

**Right now, use it with the sample company only.** It isn't ready for real customer data.

## What is stored

| What | Where | How long |
| --- | --- | --- |
| Accounts: name, email, role. Passwords only as a one-way hash | Main database (D1) | Until an owner removes the person |
| Two-step sign-in, for people who use it: the key they share with their authenticator app, and their backup codes. Both encrypted | Main database | Until they turn it off, an owner resets it, or the person is removed |
| Sign-ins that are still active. The browser and internet address are not saved | Main database | 7 days at most, or 24 hours without use |
| Workspace settings | Main database | Until you delete the install |
| Activity log: who did what and when, as codes and IDs. No names or typed text. Nobody can edit it | Main database | Until you delete the install |
| Errors: a code, a page and a count. Never the text of a message | Main database | 90 days after it last happened |
| The sample company, all made up | Main database | Until an owner removes it |
| Keys of connected tools, and what you picked for them, such as a website or channel. Encrypted | Main database | Until you disconnect the tool |
| From a CRM: companies, contacts and deals, with the history of each deal. Contacts' emails are encrypted | Main database | Until you delete the connection's data |
| From Google: daily totals of visits, key actions, search clicks and views. Nothing about single visitors or searches | Main database | Until you delete the connection's data |
| Uploaded CSV files, encrypted. Columns you don't match are deleted as soon as the import is done. The matched ones stay, so that a sync can read them again | Your file storage (R2) | The newest import of each tool, until the next one or until you disconnect. One upload that was never imported can wait beside it, until the next upload |
| Copies of what customers said on calls, for the word search in Ask | Search database (D1) | Until the call is deleted. The copy goes the next time someone searches, or that night. It is never shown on its own |
| Answers you save in Ask, with your question and any customer quotes in them | Main database | Until you delete them. They stay when the call they quote is deleted, and when an owner removes your account |
| For each use of the AI: the time, the model, how much text went in and out, the cost and the result. Never the text | Main database | Until you delete the install |
| The brain: facts, documents and questions, with every earlier version and where each fact comes from | Main database | Until you delete the install. A retired fact stays in the history |
| Weekly backups, encrypted | Your file storage (R2) | The newest eight are kept |
| App logs: time, page, result, duration and IDs | Cloudflare's logs in your account | A few days, set by Cloudflare |

To stop guessing of passwords and codes, tries are counted by a one-way fingerprint, not by a name or address. The activity log uses a fingerprint too.

Backups and saved keys are encrypted with your `ENCRYPTION_SECRET`. The rest of the database is protected by Cloudflare's own encryption, and anyone with access to your Cloudflare account can read it.

## Who touches it

| Company | What it sees |
| --- | --- |
| Cloudflare | Everything, because the app and its data run there |
| GitHub | Your copy of the code and its settings. No passwords, keys or company data |

When you ask for facts from your website, Groundroot opens up to five of its public pages, like any visitor. The website sees a request from "Groundroot", and nothing about you or your company. The text of those pages then goes to the AI described below. If AI is off, it goes nowhere.

Each tool you connect adds one or two more. Before you connect, the app shows the same list for that tool.

| If you connect | It sees |
| --- | --- |
| HubSpot, Google or Slack | It has the data already. It sees that Groundroot asks for it. Slack also gets the notes that Groundroot posts |
| Corsair, the connection platform that handles sign-ins | Your sign-ins to HubSpot, Google and Slack, and everything Groundroot reads from them on its way through. It may keep a copy of it. Its own [privacy policy](https://corsair.dev/privacy-policy) applies |
| A HubSpot key instead | Only Cloudflare and HubSpot. Corsair is not involved |
| A CSV file you upload | Only Cloudflare. It goes straight to your own account |

Corsair's sign-in pages ask for more than Groundroot uses, such as editing contacts in HubSpot or reading messages in Slack. Groundroot refuses all of that. It only reads, except for its own notes in the one Slack channel you pick.

## What the AI sees

Two things use AI, and only when you start them: a question you type or pick as an example under Ask, and facts suggested from your website under Brain. The ready-made questions don't use it.

| Step | What is sent |
| --- | --- |
| Understanding your question | Your question, today's date, and how your weeks and fiscal year run |
| Writing the answer | Your question, and only what was looked up for it: numbers with their names, approved facts, up to five customer quotes per search with the company's name, the names and stages of a company's deals, and entries from your list of changes |
| Suggesting facts from your website | The text of up to five of its public pages |

Never sent: emails and phone numbers from your contacts, the names of contacts, keys, whole transcripts, or data that your role can't see. If a customer says a person's name inside a quote, that name is sent with it.

The AI runs on Cloudflare's own service, Workers AI, in your Cloudflare account. It uses open models that were made by DeepSeek and OpenAI, but Cloudflare runs them, and your text doesn't go to either company. Cloudflare [says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) that it doesn't use this content to train AI models, doesn't share it with other customers, and processes it only as long as it takes to answer. It may keep counts, such as the time and the number of tokens, without the content.

Groundroot doesn't keep questions or answers. They are gone when you leave the page, unless you press "Save".

To switch the AI off, see [Ask](ask.md#the-spending-limit).

## Delete it

- **One person's account:** an owner removes them under People. Their ID stays in the activity log, without a name.
- **A connected tool:** disconnect it under Connections. That deletes its key here and its sign-in on the platform. Also remove Corsair from the connected apps in HubSpot, Google or Slack, or delete the service key in HubSpot. Copies that Corsair kept are deleted on its side: ask them, or delete your account there.
- **The sample company:** an owner removes it in Settings.
- **A saved answer:** delete it on the Ask page. Only the person who saved it can see it. Removing a person deletes theirs too.
- **Everything:** in Cloudflare, delete the Worker, both databases, the storage bucket and the queues. Then delete your copy on GitHub. Cloudflare can bring back a deleted database for 7 days.

After something is deleted, it can still be in backups you downloaded, in older backups in your storage, and for up to 30 days in Cloudflare's undo.

## Your duties

Groundroot is a tool, and your company decides what goes in. Privacy and call recording laws apply to you, not to the makers of this app. It was planned for US companies. It isn't built for patient data. Ask your own lawyer.
