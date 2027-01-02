# Connect your tools

Everything here happens on the **Connections** page. You need to be an owner. Editors can see the page, but can't change anything on it.

You connect each tool once, for everyone in your workspace. You can start with one and add the others later. If you don't want to connect anything yet, load the sample company in Settings.

## Two ways

| Way | What you need | Who the data passes through |
| --- | --- | --- |
| **A key** (HubSpot, Salesforce, Attio, Pipedrive, Google, Fireflies, Fathom, Zoom, Granola, Intercom, Zendesk, Slack, Microsoft Teams, Outlook calendar, PostHog, Stripe, BigQuery, OpenAI, Anthropic, Perplexity) | Someone who can make a key in that tool. About 5 minutes, 15 for Google or Pipedrive, or 20 for Salesforce | Nobody else |
| **A file** (HubSpot, Salesforce, Attio, Pipedrive, Intercom, Zendesk, Google Analytics, Search Console and calendars, and tools with no key here) | An export from the tool | Nobody else |

A key is a long password that a tool makes for one program. Groundroot encrypts it, never shows it again, and sends it only to the tool that made it. Nobody stands in between: no other company sees your sign-ins or your data.

You can change the way later. Your history, the website you picked and your own names stay.

**Never send a key by email or chat,** and delete the downloaded key file once the tool is connected.

## HubSpot

**Brings:** leads, qualified leads, pipeline, won revenue, the history of every deal and who owns it.
**Shares:** companies, contacts, deals, and the names of your pipelines, stages, owners and forms. Contacts' emails are encrypted in your database.

In HubSpot:

1. Open **Development**. You need to be a super admin, or have the "Developer tools access" permission.
2. Open **Keys**, then **Service keys**, and press **Create service key**. Name it Groundroot.
3. Press **Add new scope** and tick these four: `crm.objects.companies.read`, `crm.objects.contacts.read`, `crm.objects.deals.read` and `crm.objects.owners.read`. Press **Update**.
   - Also tick `forms` if you want the names of your forms. HubSpot has only this one box for them, which would allow changes too. Groundroot only reads them.
   - Also tick `sales-email-read` if you want to [copy when emails were sent](#activity-from-hubspot).
4. Press **Create** and confirm. Open the key, press **Show**, then **Copy**.

In Groundroot, press **Connect** beside HubSpot, paste the key and press **Connect**.

**Did you make your key before owners were read?** It keeps working. Under HubSpot, **Your key can't read everything** says what is missing and which boxes to tick. In HubSpot, open **Development**, **Keys**, **Service keys**, click the key's name, press **Edit**, add the boxes and press **Update**. The key stays the same, so you paste nothing. Then press **Sync now** in Groundroot.

Your key doesn't have to change for these, which come in since version 0.1.2: who owns a company or a contact, job titles, who unsubscribed from all email, the country of a company, why a deal was lost or won, and the contacts on a deal. Records from before get them with the next nightly sync. HubSpot keeps the buying role on the contact, so it is the same on all of their deals.

You can rename a stage or move a deal to another pipeline in HubSpot. Groundroot knows each stage by HubSpot's own ID, so a new name isn't a change, and a deal keeps its whole history.

**Your own fields:** see [Pick your own fields from a CRM](#pick-your-own-fields-from-a-crm).

### Activity from HubSpot

Groundroot can note when someone wrote, called or met: emails, calls, meetings, notes and tasks. This is off. An owner presses **Manage** at the tool, then **Choose activity**, and ticks what to copy. [Follow-ups](follow-ups.md) needs emails and calls, and meetings unless a calendar is connected.

It copies when it took place, whose contact, company and deal it was with, who in your team did it, which way it went, its title and how it ended. **It never asks for what was written or said,** unless an owner [turns that on](#what-was-written-in-hubspot). The title of an email is its subject line, so it can say something too.

- The last 26 weeks come in first. After that, new ones come in every few hours during the day, and each night. New contacts come along with them, so that a new lead doesn't wait for the night. Changes to contacts you already have, companies and deals come in at night. One that was deleted in HubSpot goes on the next Monday night.
- If you untick a kind, what was copied of it is deleted here. HubSpot keeps its own.
- The box `sales-email-read` would also let someone who has your key read the text of emails. Tick it only if you want emails.

### What was written in HubSpot

[Ask](ask.md) can also search what your team wrote in notes, meetings and calls, and emails with customers. Each of the four is off until an owner turns it on, under **Manage**, **Choose activity**, **Also copy what was written**.

**Read this first.** The text is stored in your company's own Cloudflare account. It can hold anything that people wrote. The outside security test of Groundroot is still to come, so turn on only what you would store before that. Notes and meetings say the most for the least risk, so start with those.

- **Emails only if they belong to a deal** in HubSpot. Groundroot never asks HubSpot for the text of any other, so nobody can find one here.
- It keeps the plain text, without pictures and files, and at most the first 4,000 characters. Of an email it keeps what that one says, without the older emails below it and without the signature. It can't always tell them apart.
- It is deleted after as many days as [call transcripts](calls.md#how-long-they-stay): 180 days after it took place, or the number you set.
- Owners and editors find it with Ask. Readers do only if an owner lets them open call transcripts.
- If you turn a kind off, Ask stops finding its text at once. The update that starts then deletes it here, with the answers in Ask that quote it. HubSpot keeps its own.
- An AI assistant that someone connected doesn't get it.

No more boxes are needed for notes, meetings and calls. Emails need `sales-email-read`. If the key may not read a text, the rest still comes in, and **Your key can't read everything** says which box to tick. Then press **Sync now**.

Apart from `forms`, these boxes can only read. If you want Groundroot to change close dates for you, [Clean-up](clean-up.md#let-groundroot-change-close-dates) needs a second one.

To move to a different HubSpot account, disconnect first and choose **Delete it**. Otherwise records of both accounts end up side by side.

## Salesforce

**Brings:** leads, qualified leads, pipeline, won revenue and the history of every opportunity.
**Shares:** accounts, contacts, leads, opportunities, and the names of your stages and users. Contacts' and leads' emails are encrypted in your database.

[Connect Salesforce](guide/salesforce.md) has every step. In short: a Salesforce admin makes a user who can only read, and an app that acts as this user. You paste the app's consumer key, its consumer secret and the address of your Salesforce.

- **A permission is missing?** Groundroot looks at each kind of record and each field before it connects, and names the one that is missing.
- **View All Records** is the one it can't check. Without it, Salesforce leaves records out and doesn't say so, and your numbers are too low.
- **One person counts once.** Salesforce keeps a converted lead next to the contact it became. Groundroot counts only the contact, from the day the lead came in. It counts as qualified on the day it was converted.
- **Owners, titles, who opted out of email, the billing country and the contacts on an opportunity** come in too. If the user may not see one of these fields, everything else still comes in, and Connections says what is missing. Salesforce has no field of its own for why a deal was lost.
- **Money** stays in the currency of each opportunity.
- **Earlier owners** of an opportunity come in only if your company tracks that field, and only as far back as Salesforce keeps it. Otherwise a new owner shows from the next night on.
- **Activity:** emails, calls, meetings and tasks, if an owner picks them under **Manage**, **Choose activity**. Only the title, when, with whom and how it ended. Never what was written. Notes aren't offered, because Salesforce keeps most of them as files. Emails that Einstein Activity Capture shows aren't stored in Salesforce, so they can't come in either.
- **New leads and contacts** come in every few hours along with the activity, so that [Follow-ups](follow-ups.md) can say who waits for a first answer. Everything else comes in at night.
- **Pick your own fields,** such as a renewal date: see [below](#pick-your-own-fields-from-a-crm).
- **Clean-up never changes anything in Salesforce.** It lists what it finds.
- **Files from before** keep their history, also files and a Google Sheet under Another CRM. See [the guide](guide/salesforce.md#when-you-used-files-before).

To move to a different Salesforce, disconnect first and choose **Delete it**. Otherwise records of both end up side by side.

## Attio

**Brings:** leads, qualified leads, pipeline, won revenue and the history of every deal.
**Shares:** companies, people, deals, and the names of your stages and members. People's emails are encrypted in your database. Attio always sends all attributes of a record. Groundroot keeps what it needs and drops the rest at once.

[Connect Attio](guide/attio.md) has every step. In short: an Attio admin makes an access token with three scopes on Read, and you paste it. Groundroot refuses a token that could change something.

- **Deals** are off in Attio until an admin switches them on. Without them, companies and leads come in, and Connections says what stays empty.
- **Your own attributes:** a close date, a source, a campaign and the day someone was qualified have no fixed place in Attio. Groundroot looks for the names in [the guide](guide/attio.md#3-give-it-what-attio-has-no-place-for), and Connections says which it didn't find.
- **Won and lost** come from the names of your stages.
- **The people on a deal, job titles and the country of a company** come from Attio's own attributes. Attio has no buying roles. Who owns a company or a person, who opted out of email, and why a deal was lost come in if you have an attribute for it.
- **People that Attio added by itself,** from a mailbox or a calendar, don't count as leads.
- **Earlier values** of stage, owner, value and close date come in for every deal, with the day of each change.
- **Activity:** calls, meetings and tasks, if an owner picks them under **Manage**, **Choose activity**. Only the title, when, with whom and how it ended. Of a task not even the title, because Attio has only its text. Emails and notes don't come in.
- **Pick your own fields,** such as a renewal date: see [below](#pick-your-own-fields-from-a-crm).
- **Clean-up never changes anything in Attio.** It lists what it finds.
- **New people** come in every few hours along with the activity, if an owner picked any. Everything else comes in at night.
- **Files from before** keep their history, also files and a Google Sheet under Another CRM. See [the guide](guide/attio.md#when-you-used-files-before).

To move to a different Attio workspace, disconnect first and choose **Delete it**. Otherwise records of both end up side by side.

## Pipedrive

**Brings:** leads, qualified leads, pipeline, won revenue and the history of every deal.
**Shares:** organizations, people, deals, and the names of your stages and users. People's emails are encrypted in your database. Pipedrive sends more with each record. Groundroot keeps what it needs and drops the rest at once.

[Connect Pipedrive](guide/pipedrive.md) has every step. In short: an admin makes a user with few rights, and you paste the address of your Pipedrive and that user's API token.

- **The token can do all that its user can.** Pipedrive has none that only reads. Groundroot itself refuses every request that isn't a reading one before it leaves. Few rights for the user are what protects you if the token is stolen.
- **Each user has only one token.** A new one stops every tool that uses the old one. So don't share the user with another tool.
- **Won and lost** show as two more stages after your last one, because in Pipedrive a won deal stays where it was.
- **Your own fields:** a source, a campaign and the day someone was qualified have no fixed place in Pipedrive. Groundroot looks for the names in [the guide](guide/pipedrive.md#4-give-it-what-pipedrive-has-no-place-for), and Connections says which it didn't find.
- **The people on a deal** come in with it. A deal with more than one costs a question of its own, and only when something changed. Pipedrive has no buying roles.
- **Job titles** come only if contact sync is on in Pipedrive, and **who unsubscribed** only if your company has Campaigns.
- **Earlier values** of stage, status, owner, value and close date come in for every deal, with the day of each change. Pipedrive limits how much all your tools may ask in a day. With many deals, the first sync takes some nights.
- **Activity:** calls, meetings and tasks, if an owner picks them under **Manage**, **Choose activity**. Only the title, when, with whom and the outcome. Emails and notes don't come in.
- **New people** come in every few hours along with the activity, if an owner picked any. Everything else comes in at night.
- **Pick your own fields,** such as a renewal date: see [below](#pick-your-own-fields-from-a-crm).
- **Clean-up never changes anything in Pipedrive.** It lists what it finds.
- **Files from before** keep their history, also files and a Google Sheet under Another CRM. See [the guide](guide/pipedrive.md#when-you-used-files-before).

To move to a different Pipedrive company, disconnect first and choose **Delete it**. Otherwise records of both end up side by side.

## Choose how a tool syncs

For every tool that is connected with a key and brings data. An owner does this.

1. Under **Connections**, press **Manage** at the tool, then **Sync settings**. At the top you see when the last sync started and when the next one does.
2. Pick how often: **Each night**, **Every 4 hours**, **Every hour** or **Only by hand**.
3. For HubSpot, Salesforce, Attio and Pipedrive, also pick what counts: leads, deals, single pipelines, and only what was created from a day on.
4. If you changed what counts, press **See what changes**. You see how many deals and leads stop counting, or count again. Then press **Save**.

- **If you can't pick one, it says why.** Tools with one total for each day, such as Google Analytics, have nothing newer to read during the day. Google charges for each read from BigQuery. Fireflies allows 500 requests a day on its free plan. For a CRM it goes by how many records you have: a sync may use at most a quarter of what the tool's smallest plan allows in a day, and half of what Cloudflare's paid plan includes for the database.
- **On Cloudflare's free plan,** stay with each night. Hourly syncs of more than about a thousand records can use up what it allows in a day.
- **Only by hand** means that nothing comes in until an owner presses **Sync now**. Pages don't call the tool late then.
- **What you leave out isn't deleted.** It still comes in and only stops counting. Choose it again, and the numbers are as they were, also the saved weeks from before.
- The choice goes into the list of changes, and every number it touches says what is left out. Companies and people stay on their pages.
- A pipeline that is new in your CRM counts until you untick it.

## Pick your own fields from a CRM

For HubSpot, Salesforce, Attio and Pipedrive, when they are connected with a key. An owner does this.

1. Under **Connections**, press **Manage** at your CRM, then **Choose fields**.
2. Say which field holds the region of a company, the start of its contract, its renewal date, and why a deal was lost or won. **Standard** means what Groundroot takes by itself. **No field** leaves it empty.
3. Tick up to 20 more fields of companies and deals, for filters, lists and conditions. Type a part of the name to find one.
4. Press **Save**. An update starts, and brings the fields for old records too.

- The list comes fresh from your CRM each time. It has only fields that your key can read. Fields that link to other records, files and what HubSpot marks as sensitive aren't in it. From Pipedrive, people, addresses, phone numbers and sums with a currency aren't either.
- If a name sounds private or secret, such as "Date of birth" or "Password", Groundroot warns you, and copies it only if you tick a box. It looks only at the name, so check for yourself too.
- A field you untick is deleted here at once. Your CRM keeps its own.
- If a field is deleted or renamed in the CRM, everything else still comes in, and the card says so. A region, a date or a reason from that field stays as it was.
- Files and Google Sheets have columns for the region, the two dates and the reason. They can't bring fields of your own.

## Google Analytics, Search Console, Ads and Calendar

**Ads brings:** what each campaign cost on each day, its clicks and the leads Google counts, the same by keyword, search term and landing page for the 25 with the most spend, and whether a campaign is running and its budget. No people.
**Analytics brings:** visits and key actions by channel, visits by device, visits and key actions for the 25 pages where most visits start, and how many people visited in the last 7 and 28 days. All of these are totals for each day. Nothing about single visitors. A page with an email in its address is counted with the other pages, without its address.
**Search Console brings:** clicks and views in Google search, one total a day. By week, also the pages and searches that count most, with their place in the results. A search with an email address or a long number in it is left out. If you follow a [page group](reports.md#page-groups), also whether its pages are in Google's index.
**Calendar brings:** meetings with someone from outside your company. [More below](#google-calendar).

All four, and a [Google Sheet](#google-sheets), use a **service account**: a Google account for a program instead of a person. It sees nothing until you let it into a website, an ad account or a calendar. One key works for all of them. It is free, and Google asks for no card.

### 1. Make the service account and its key

1. Open [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts) and sign in. If Google asks for a project, pick one or create one named Groundroot.
2. Turn on what you need. Check each time that your project is picked at the top, then press **Enable**:
   - For Analytics: the [Google Analytics Admin API](https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com) and the [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
   - For Search Console: the [Google Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com).
   - For Ads: the [Google Ads API](https://console.cloud.google.com/apis/library/googleads.googleapis.com). Then ask for access, once: open [Google Ads API access](https://console.cloud.google.com/google/ads-apis/overview), press **Upgrade access level**, then **Apply for access**. Google gives the first level, called Explorer, by itself [in most cases](https://developers.google.com/google-ads/api/docs/api-policy/access-levels). It allows 2,880 requests a day, and Groundroot needs a few.
   - For Calendar: the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
3. Back under **Service accounts**, press **Create service account**. Name it Groundroot, press **Create and continue**, leave the optional parts empty, and press **Done**.
4. Click the email address of the new account and open **Keys**. Press **Add key**, then **Create new key**. Keep **JSON** and press **Create**. Google downloads a file, and only this once.

### 2. Give the key to Groundroot

Press **Connect** beside the Google tool, choose the file and press **Connect**. Groundroot shows the address of the service account. It ends in `gserviceaccount.com`.

If another Google tool is connected already, press **Use this key** instead. You don't need the file again.

### 3. Let the address in

**In Google Analytics,** as an Administrator:

1. Open **Admin**. Under **Property**, open **Access Management**.
2. Press **+**, then **Add users**, and paste the address.
3. Untick **Notify new users by email**, keep the role **Viewer**, and press **Add**.

**In Search Console,** as an owner of the website there:

1. Pick your website. Open **Settings**, then **Users and permissions**.
2. Press **Add user** and paste the address.
3. Choose the permission **Restricted**, and press **Add**.

**In Google Ads,** as an Admin of the account that runs the ads. An account that only manages others has no spend of its own:

1. Open **Admin**, then **Access and security**, then **Users**.
2. Press **+** and paste the address.
3. Choose **Read only**, and press **Add account**. If your account asks for a second admin's approval, that person has to confirm it. [Google's own steps](https://developers.google.com/google-ads/api/docs/oauth/service-accounts).

Google has no permission for programs that only reads ads. That is why the role **Read only** matters: with it, Google refuses every change. Groundroot asks only for reports either way.

### 4. Pick the website or the ad account

Press **Look again** in Groundroot. It can take a few minutes until the website shows up. If you closed the window, press **Pick the website**.

For Search Console, also check your own names: the words that mean someone was already looking for you, such as your company and product names, and common misspellings. Groundroot suggests them from your home page with Cloudflare's AI. If it can't read the page or the AI is off, it starts with the name in the address. Groundroot uses them to tell those searches from all the others.

Google shows search numbers two to three days late. That is normal.

### If Google blocks the key

You see **"Service account key creation is disabled"**. Google does this by default in organizations made since May 2024. There are three ways on:

- **Use a project outside the organization,** such as one you create with a personal Google account. The service account can still be let into your company's Analytics, unless your admins refuse outside addresses.
- **Ask for an exception for this one project.** It needs someone with the role **Organization Policy Administrator**:
  1. Open [organization policies](https://console.cloud.google.com/iam-admin/orgpolicies) and pick the project.
  2. Filter for `iam.disableServiceAccountKeyCreation` and open **Disable service account key creation**. Newer organizations may have `iam.managed.disableServiceAccountKeyCreation` instead, or both.
  3. Press **Manage policy**, choose **Override parent's policy**, add a rule with **Enforcement** set to **Off**, and press **Set policy**.
  4. Make the key, then turn the rule on again. The key you made keeps working.
- **Use a file.** See [below](#upload-a-file).

Google's own page about this is [Troubleshoot organization policies](https://docs.cloud.google.com/iam/docs/troubleshoot-org-policies).

### If Google refuses the address

Search Console may say **"Failed to add user: email not found"**, and Analytics **"This email doesn't match a Google Account"**. First compare the address with the one that Groundroot shows. If it is right, the problem is Google's: since spring 2026 it often refuses new service accounts.

**For Analytics there is a way around the form.** Google's own page can add the address. This worked for us in December 2026, right after the form had refused it:

1. In Google Analytics, open **Admin**, **Property**, **Property details**, and copy the **Property ID**. It is only digits.
2. Open [Google's page for adding an address](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1alpha/properties.accessBindings/create) and find **Try this method**.
3. As **parent**, enter `properties/` and your Property ID, such as `properties/123456789`.
4. As **Request body**, enter this with your own address:

   ```json
   { "user": "groundroot@your-project.iam.gserviceaccount.com", "roles": ["predefinedRoles/viewer"] }
   ```

5. Press **Execute**, sign in as an Administrator of your Analytics, and allow it. **200** means that it worked. Press **Look again** in Groundroot.
6. Google's page now has a permission to manage your Analytics users. Take it back in [your Google account](https://myaccount.google.com/connections). Groundroot never gets that permission.

**For Search Console, and if that doesn't help:**

- Keep the same account. Try again after a few hours, then once a day.
- If your company has an older service account, make a key for that one. It usually works at once.
- Until then, [use a file](#upload-a-file). You can change to the key later and keep your history.

## Google Sheets

If someone keeps your ad spend, customers, signups, or links and rankings in a Google Sheet, Groundroot can read that sheet each night, so nobody has to save and upload a file. You find it at the tools that take a file: **Another CRM**, **Ad spend**, **Links and rankings** and **Another product tool**. We haven't tried it with a real Google Sheet yet, only with a stand-in for Google.

1. Under **Connections**, find the tool and press **Read a Google Sheet**.
2. Choose the key file of a service account. If you have none, make one with [the steps above](#1-make-the-service-account-and-its-key), and turn on the [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com). If another Google tool is connected already, you can use its key.
3. In Google Sheets, press **Share**, paste the address that Groundroot shows, and choose **Viewer**.
4. Copy the address of the sheet from your browser, and paste it in Groundroot.
5. Pick the tab, and what is in it.
6. Check which column is which, and press **Save and load**.

After that, it is read every night and when you press **Sync now**. The rules are those of [a file](connect-files.md#what-a-file-must-look-like): the same checks, the same list of rows that were left out, and a row that you change is updated and never doubled. A row that you delete in the sheet stays in Groundroot, as with a newer file.

**What it can't do:**

- One tool reads one tab, with one kind of record. So a sheet at Another CRM brings companies, contacts or deals, and not all three.
- If you upload a file at the same tool, Groundroot stops reading the sheet and forgets its key. What came in stays.
- A tab can have up to 100,000 rows, 1,000 columns and about 10 MB of text.

**What the key can see:** every spreadsheet that is shared with the service account, with all of its tabs. Google can't limit it to one. Groundroot asks for the tab you picked and the names of the tabs, and for nothing else. Keep the data for Groundroot in a spreadsheet of its own. A sheet that is open to anyone with the link can be read without sharing it, so don't open it that way.

| It says | What to do |
| --- | --- |
| The sheet isn't shared | Share it with the address shown at the tool, then press **Sync now** |
| The tab isn't there any more | Give it its old name back and press **Sync now**, or press **Manage**, then **Change the sheet** |
| A column isn't there any more | The same |
| Dates or numbers can be read in two ways | Press **Manage**, **Change the sheet**, and save once more. The note at the column says what to change in the sheet |
| It is an Excel file | In Google Sheets, pick **File**, then **Save as Google Sheets**, and share the new one |

If your company doesn't allow sharing with anyone outside, a Google Workspace admin can [allow it](https://knowledge.workspace.google.com/admin/drive/manage-external-sharing-for-your-organization). Or save the sheet as CSV and upload it.

## Google Ads

Pick the one ad account that your ads run in. The first sync reads the last 26 weeks. After that, new days come in every night, and the last 30 are read again, because Google goes on adding leads to the day of the click. If your conversion window in Google Ads is longer, choose up to 90 days under **Data that arrives late**. [Paid media](reports.md#paid-media) shows all of it.

Searches with an email address or a phone number in them are never copied. They are counted with "All others".

**Not yet tried with a real account.** We built this from Google's documentation and tested it against made-up answers. If something doesn't work, [tell us](https://github.com/sneurgaonkar/groundroot/issues) and use [a file](connect-files.md) until then.

## Google Calendar

**Brings:** the title, start time and guests of meetings with someone from outside your company, from the last 7 days to the next 14. [Meeting briefs](accounts.md) are made from them.
**Leaves out:** descriptions, places, links, attachments, private events, all-day events, and meetings that the person declined. A guest's email is kept only as a one-way fingerprint.

Make the key [as above](#1-make-the-service-account-and-its-key), or use the one you have. Then each person shares their own calendar. Add only people who agreed to it.

### Share a calendar

1. On a computer, open [Google Calendar](https://calendar.google.com/). Under **My calendars**, point to your own calendar, press the three dots, and open **Settings and sharing**.
2. Under **Share with specific people or groups**, press **Add people and groups**, and paste the address of the service account.
3. Choose **See event details**. That can only read. Press **Send**.
4. In Groundroot, add the calendar's address to **Calendars to read**, one on each line, and press **Save**. A person's calendar has the same address as their email.

Google's own guide is [Share your calendar with someone](https://support.google.com/calendar/answer/37082). **To stop,** take the address off the list, or remove the service account in the same Google settings. Coming meetings from that calendar go with the next update.

### If a calendar can't be read

- **Google won't share with the address, or only offers free and busy times.** In a company account, an admin has to allow it. In the Google Admin console, they open **Apps, Google Workspace, Calendar, Sharing settings**. Under **External sharing options for primary calendars**, they choose **Share all information, but outsiders cannot change calendars**. It applies to the whole company, so ask before you change it. [Google's guide for admins](https://knowledge.workspace.google.com/admin/calendar/set-google-calendar-sharing-options)
- **Meetings come in without their guests.** The organizer has hidden the guest list. Only the organizer is known then.
- **Google refuses the address.** See [above](#if-google-refuses-the-address), or use a file.

### Use a calendar file

Press **Use a file instead** beside Google Calendar or Outlook calendar and choose a file that ends in `.ics`. Outlook and Apple calendars can save one too, and the dialog has the steps. The file is read once and not kept. It doesn't update by itself, so upload a new one each week, or when a meeting changes. A new file replaces the coming meetings of the last one.

## Outlook calendar

**Brings and leaves out:** the same as [Google Calendar](#google-calendar).
**Shares:** nothing new. Microsoft sends the whole published calendar, and Groundroot drops descriptions and places while it reads.

> **Check this first.** Groundroot matches a meeting to a company by its guests. Since spring 2026, people [report](https://learn.microsoft.com/en-us/answers/questions/5927937) that Microsoft leaves guests out of published calendars. When you connect, Groundroot says so at once if your calendar names nobody. Then use [a calendar file](#use-a-calendar-file).

1. Open [Outlook on the web](https://outlook.office.com/calendar/). Each person does this for their own calendar, if they agree to it.
2. Open **Settings**, **Calendar**, **Shared calendars**.
3. Under **Publish a calendar**, pick the calendar and **Can view all details**, and press **Publish**.
4. Copy the **ICS** link, not the HTML link.
5. In Groundroot, press **Connect** beside Outlook calendar and paste it. For several people, paste all of their links with a space between them, 20 at most.

Microsoft's own guide is [Publish and subscribe to calendars](https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars).

- **Treat the link like a password.** Whoever has it can read the calendar, descriptions included, without signing in. Groundroot encrypts it and never shows it again. **To stop,** unpublish the calendar in the same settings.
- **To add or take out a person,** press **Manage**, then **Replace the link**, and paste all the links again.
- **A meeting that moves** has moved here by the next morning. Groundroot reads the links at night and at 5:30 PM. Microsoft doesn't say how quickly it updates them, so now and then it can take a day longer.
- **Repeating meetings** follow their changes: times that were canceled go, and one that moved shows its new time.
- **No "Publish a calendar" there?** An admin has turned it off, or allows less detail. They can change it in the sharing policy of Exchange.
- **A meeting whose time zone Microsoft doesn't explain** is left out and named, never guessed.
- Nobody has tried this with a real Outlook yet, only with made-up calendars in the same form.

### If a link isn't enough

A company that may not publish calendars, or whose links name no guests, needs an app that its Microsoft admin registers. **Groundroot can't use one yet.** This is what it would take:

- An app registration in Microsoft Entra, with its tenant ID, client ID and a secret or certificate. A secret runs out, after 24 months at most, so someone has to renew it.
- The right to read calendars, `Calendars.Read`, limited to named mailboxes with [role-based access for applications](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) in Exchange Online. Granted in Entra as well, it would open every mailbox in the company, because the two add up.
- Two more addresses on Groundroot's list: `login.microsoftonline.com` for a token, and `graph.microsoft.com` to read one person's [calendar view](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview), asked for titles, times and guests only.

## Fireflies

**Brings:** finished transcripts with their title, day, speakers and guests. The first load covers 26 weeks.
**Shares:** what that person can see in Fireflies. Groundroot can't change anything there, and never joins a call.

First, an owner [confirms](calls.md#before-the-first-one) that everyone on your calls agrees to it.

1. Sign in to Fireflies as the person whose calls you want. The key of a team admin also sees the team's calls.
2. Open **Integrations**, then **Fireflies API**, and press **Get API Key**. It is also in Settings, under **Developer settings**.
3. Copy the key. If you are offered a key with chosen rights, one that may only read meetings is enough.
4. In Groundroot, press **Connect** beside Fireflies, paste the key and press **Connect**.

On the free plan, Fireflies answers a limited number of requests a day. A long history can take a few nights. Each night goes on where the last one stopped.

## Fathom

**Brings:** finished transcripts with their title, day, speakers and guests. The first load covers 26 weeks.
**Shares:** the calls that person recorded, and the ones shared with them or their team. Groundroot can't change anything there, and never joins a call.

First, an owner [confirms](calls.md#before-the-first-one) that everyone on your calls agrees to it.

1. Sign in to Fathom as the person whose calls you want.
2. Open **User Settings** and find **API Access**.
3. Make a new key and copy it.
4. In Groundroot, press **Connect** beside Fathom, paste the key and press **Connect**.

If some calls are missing, share them in Fathom with the person who made the key.

## Zoom

**Brings:** the transcripts that Zoom writes of your meetings, with their title, day, speakers and guests. The first load covers 26 weeks.
**Shares:** the meetings of your whole Zoom account. Groundroot can't change anything there, never joins a meeting, and never asks for video, sound, chat or what Zoom's AI wrote about a meeting. Of a meeting with only your own people, it doesn't ask for the words either.

First, an owner [confirms](calls.md#before-the-first-one) that everyone on your calls agrees to it. Zoom shows a notice in the meeting, but it doesn't tell Groundroot who agreed.

You need a Pro, Business or Enterprise plan and someone who is an admin in Zoom.

1. In Zoom's admin settings for meetings, turn on **Meeting transcript** and let it start by itself. Also turn on **Meeting summary**: Groundroot finds your meetings by their summaries, and doesn't read those.
2. Open the [Zoom App Marketplace](https://marketplace.zoom.us/). Under **Developers**, choose **Build an app**, then **Server-to-Server OAuth app**. Name it Groundroot.
3. Under **Information**, fill in a contact name and email.
4. Under **Scopes**, add these three and no others. Each can only read:
   - `meeting:read:list_summaries:admin`: which meetings there are
   - `cloud_recording:read:meeting_transcript:admin`: their transcripts
   - `meeting:read:list_past_participants:admin`: who was in them
5. Under **Activation**, activate the app.
6. Open **App Credentials**. In Groundroot, press **Connect** beside Zoom and paste the account ID, the client ID and the client secret.

**If calls are left out:** Zoom shows the email address of a guest only if they were invited through a calendar that is connected to Zoom, registered for the meeting, or signed in. Without one, Groundroot can't tell which company was there. It leaves the call out and lists it.

**If you record to the cloud:** the transcript of a cloud recording is another one. The right to read it would also show every video, so Groundroot doesn't ask for it. Download such a transcript in Zoom and upload it as a file.

We built this from [Zoom's documentation](https://developers.zoom.us/docs/api/meetings/) and haven't tried it with a real account. Zoom doesn't say on which of its addresses every transcript lies. If yours lie at one that we don't know, Groundroot asks nothing there and lists the calls.

## Granola

**Brings:** finished transcripts with their title, day, speakers and guests. The first load covers 26 weeks.
**Shares:** the notes in the spaces you pick for the key. Groundroot can't change anything there. Granola sends its own summary along with each note, and Groundroot doesn't keep it.

First, an owner [confirms](calls.md#before-the-first-one) that everyone on your calls agrees to it. Granola doesn't say in its notes who agreed.

You need to be an admin in Granola, with the Business or Enterprise plan.

1. In Granola, open **Connect**, then **Workspace API keys**.
2. Make a key named Groundroot. Pick only the spaces that hold customer calls. Private notes stay out.
3. Copy it. In Groundroot, press **Connect** beside Granola, paste the key and press **Connect**.

Don't use a personal key. One for personal notes can also add notes and delete them, and Groundroot can't see which kind you pasted.

**If a call gives no quotes:** Granola often knows only two voices, whoever took the note and everyone else together. Groundroot doesn't guess who of them spoke. Open the call under **Voices**, press **Change who the customers are**, and it is read again.

We built this from [Granola's documentation](https://docs.granola.ai/introduction) and haven't tried it with a real account.

## Gong, and why it has no key

A key for [Gong's API](https://help.gong.io/docs/receive-access-to-the-api) can't be limited: Gong says that [its keys have no scopes](https://help.gong.io/apidocs/gong-api-overview). Whoever holds one can also add calls, read the emails and CRM records that Gong keeps, and delete a person's data there. That is far more than transcripts, so Groundroot doesn't ask for one.

Gong can limit an [app with a sign-in of its own](https://help.gong.io/docs/create-an-app-for-gong) to reading calls. Groundroot has no such sign-in to other tools today.

Download the transcripts you need in Gong and [upload them as files](calls.md#upload-files).

[Bring in your calls](calls.md) says how, for any other recorder too, and how calls find their company and deal.

## Intercom

Groundroot shows on a company's page, and in meeting briefs, how many tickets are open, how many are urgent, since when, and what they are about. **It keeps nothing that someone wrote, not even a subject.**

You make a private app in your own workspace and paste [its token](https://developers.intercom.com/docs/build-an-integration/learn-more/authentication):

1. Sign in to Intercom as someone who can see all conversations. [The token sees only what that person sees](https://developers.intercom.com/docs/build-an-integration/learn-more/authentication/oauth-scopes).
2. Open **Settings**, **Integrations**, **Developer Hub**, and press **New app**. Name it Groundroot and choose your workspace.
3. In the app, open **Configure**, **Authentication**, and press **Edit**. Tick these four and nothing else: **Read conversations**, **Read tickets**, **Read one user and one company**, and **Read and list users and companies**.
4. Copy the access token on that page.
5. In Groundroot, open **Connections** and **Intercom**. Paste the token, and the address of your Intercom from the browser. The address says if your data is in the US, Europe or Australia.

Good to know:

- **The token can read more than Groundroot does.** Intercom has no right that leaves out the text, and sends it along with each conversation. Groundroot drops it at once, before anything is saved. If that is too much for you, [use a file](connect-files.md#support-tickets-as-a-file) without the text.
- **What counts:** conversations that a customer began, or that began with your bot, and customers' tickets. A message that your team sent to many people doesn't count. All that are open come in, and the closed ones that changed in the last year.
- **Waiting for the customer** means that your team wrote last, or snoozed it.
- **Urgent** means the priority Urgent. High doesn't count.
- **The topic** is the type of a ticket, or a topic that you set up in Intercom. Anyone can type a tag, so a tag counts only if it is a common word such as Billing.
- **The company** is found by its website or its exact name in your CRM.
- **Did you upload Intercom's tickets as a file under Another support tool?** Delete that data first, or each ticket counts twice. A file that you uploaded under Intercom itself is no problem.
- We have read Intercom's documentation, and haven't tried a real account yet.

## Zendesk

The same as [Intercom](#intercom): how many tickets a company has open, how many are urgent, since when, and what they are about. **Nothing that someone wrote is kept, not even a subject.**

An admin makes [an OAuth client](https://support.zendesk.com/hc/en-us/articles/4408845965210-Using-OAuth-authentication-with-your-application) in your own Zendesk. API tokens don't work here: Zendesk ends them on April 30, 2027, and one can do all that its admin can.

1. Sign in as an admin, best with an account made for such connections. The client sees what this person sees, and stops when they leave.
2. In **Admin Center**, open **Apps and integrations**, **APIs**, **OAuth clients**, and press **Add OAuth client**. Name it Groundroot.
3. As client kind, choose **Confidential**. If it asks for a redirect URL, enter `https://localhost`. Groundroot doesn't use it.
4. Under scopes, allow `tickets:read`, `organizations:read` and `account_settings:read`, and no others. The last one is for the names in your drop-downs. It can be left out. An empty list allows everything.
5. Save, and copy the identifier and the secret. Zendesk shows the secret in full only once.
6. In Groundroot, open **Connections** and **Zendesk**. Paste both, and the address of your Zendesk, such as `https://harborlane.zendesk.com`.

Good to know:

- **The secret can read more than Groundroot does.** Zendesk has no right that leaves out the text, and sends it along with each ticket. Groundroot drops it at once, before anything is saved. If that is too much for you, [use a file](connect-files.md#support-tickets-as-a-file) without the text.
- **What counts:** all tickets that are open, and the ones solved or closed in the last 120 days. Zendesk's list leaves out older ones.
- **Waiting for the customer** means Pending. On-hold counts as open.
- **Urgent** means the priority Urgent. High doesn't count.
- **The topic** comes from an active drop-down field that is called Topic, Category, Contact reason, Issue type, Request type or the like. Without one it is Zendesk's own type, such as Question or Incident. Tags aren't used, because Zendesk can make them out of a customer's words.
- **The company** is found by the organization's first domain, or by its exact name in your CRM. A ticket without an organization belongs to no company here.
- **Did you upload Zendesk's tickets as a file under Another support tool?** Delete that data first, or each ticket counts twice. A file that you uploaded under Zendesk itself is no problem.
- We have read Zendesk's documentation, and haven't tried a real account yet.

## Slack

**Brings:** a note when a sync fails or a backup is missed, and one when it is fixed.
**Shares:** nothing. Groundroot can only post to the one channel you pick. It can't read messages, or see your channels or people.

1. Open [Slack's app page](https://api.slack.com/apps?new_app=1) and press **Create New App**. Choose **Pick features** and press **Continue**. Name the app Groundroot, choose your workspace, press **Continue** until you can review it, then press **Create**.
2. In the app's menu, open **Incoming Webhooks** and switch **Activate Incoming Webhooks** on.
3. Press **Add New Webhook to Workspace**, pick the channel, and allow it. For a private channel, you have to be in it yourself.
4. Under **Webhook URLs for Your Workspace**, copy the new address.
5. In Groundroot, press **Connect** beside Slack, paste the address, and press **Connect and send a first note**.

A first note arrives in the channel. **Send a test note** posts another one at any time. Everyone in that channel sees the notes. To use another channel, add a second webhook in the same Slack app, and press **Manage**, then **Replace the address**.

Treat the address like a password: whoever has it can post to that channel. Slack turns off addresses that it finds in public.

## Microsoft Teams

**Brings:** the same notes as Slack. Connect one of them, or both: then each gets every note once.
**Shares:** nothing. Groundroot can only send notes to one workflow, which posts them to one channel. It can't read messages, or see your channels or people.

1. In Teams, find the channel for the notes. Point to it, press the three dots, and open **Workflows**.
2. Pick the template **Send webhook alerts to a channel**. Check the team and the channel, and press **Save**.
3. If it asks who can trigger the workflow, choose **Anyone**. Groundroot can't sign in to Microsoft, so a workflow for people in your company refuses its notes.
4. Copy the webhook link that Teams shows.
5. In Groundroot, press **Connect** beside Microsoft Teams, paste the link, and press **Connect and send a first note**.

Look in the channel. Teams tells Groundroot only that the workflow took the note, not that it was posted. If none arrives within a minute, open the workflow in Teams and look at its latest runs.

- **Treat the link like a password.** Whoever has it can post to that channel.
- **The workflow belongs to the person who made it,** and stops when their account is closed. Add a second owner to it in Teams.
- **Whoever can edit the workflow can also send the notes somewhere else.** Keep its owners few.
- Older links, with `webhook.office.com` or `logic.azure.com` in them, no longer work at Microsoft. Links from Microsoft's clouds for governments and for China aren't supported yet.
- Nobody has tried this with a real Teams yet, only with a stand-in.

### One morning message

Many small notes are easy to miss. Under **Settings, Morning message**, an owner can have one message instead, at 8 AM in the workspace's time zone:

- the questions that wait for an answer, each with a link to it,
- the problems, such as a tool that stopped syncing,
- what is new: an approved weekly review, suggestions to look at, and what your automations noticed.

While it is on, these don't send notes of their own. What may mean that someone broke in, such as many failed sign-ins or a new owner, still goes to Slack or Teams at once. If nothing is new, no message is sent. It holds counts, titles of Groundroot's own pages and links, and never the name of a person, a company or a deal.

If Slack or Teams can't take it, Groundroot tries again until noon. If it doesn't answer in time, the message may be there or not. It isn't sent twice, and what was in it comes again the next day. **Runs** shows how each one went. Its links use the address you had when you turned it on. After you move Groundroot to another address, turn it off and on again.

## Slack channels

**Brings:** single sentences that your team writes about a feature, a competitor or a buyer's question. Each night they are compared with your facts, and [Keep current](brain.md#keep-current) suggests what may have to change.
**Leaves out:** everything else that is written there, direct messages, replies in threads, files, what programs and guests write, and channels shared with another company.

This is a second app, next to the one for notes. Tell your team first. In some countries a works council has a say.

1. In Groundroot, press **Connect** beside Slack channels, and open the link **Make the app in Slack**. Slack shows the app with everything filled in. Choose your workspace, press **Next** and then **Create**.
2. In the app's menu, open **Install App**, press **Install to Workspace**, and allow it.
3. Copy the **Bot User OAuth Token**, paste it in Groundroot, and press **Connect**.
4. In Slack, open each channel you want it to read, or to get notes in, and type `/invite @Groundroot`.
5. In Groundroot, tick the channels and press **Save**. Then press **Post the notices**.

The notice is one fixed text in each channel. It says that Groundroot reads there, what it keeps and for how long. Reading starts with what is written after it. If Slack doesn't say whether it arrived, look in the channel, then press **It's there** or **Post it again**.

A sentence is kept for 90 days. It goes sooner if you take the tick away, or if its message is deleted in Slack: that night if it is from the last week, otherwise on the next Monday night. After you disconnect and connect again, each channel needs a new notice.

Whoever stands under "Who keeps it right" at a feature or a product fact in the Brain speaks for the product. Only their sentences can suggest that a feature is live. Their email in Slack has to be the one of their account here.

### Notes to a channel or a person

With this app, an [automation](clean-up.md#automations) can write to any channel the app is in, or send a direct message to one person. You don't have to let it read a channel for that: after step 3 you can close the window.

- **People:** someone with an account here, whose email is the same in Slack. They have to be a full member. Guests, people of other companies and people who left get nothing, and the automation says so.
- **Channels:** only your company's own. One that is shared with another company, or about to be, isn't on the list and gets nothing. Everyone in the channel sees the note, guests of that channel too.

| The app's right | What for |
|---|---|
| `chat:write` | Posting the notice and the notes |
| `im:write` | Opening a direct message to one person |
| `users:read.email` | Finding a teammate by the email of their account here |
| `users:read` | Slack gives the one above only with this one. Groundroot uses it to see that someone is a full member, and never asks for the list of members |
| `channels:read`, `groups:read` | Listing the channels the app is in, and whether one is shared |
| `channels:history`, `groups:history` | Reading the channels you pick |

**If you made the app before January 2027,** it is missing `im:write`. Everything else goes on without it. To add it, open [your Slack apps](https://api.slack.com/apps), pick the app, open **OAuth & Permissions**, and under **Bot Token Scopes** add `im:write`. Then press **Reinstall to Workspace**. The token normally stays the same. If Slack shows a new one, paste it in Groundroot.

We have tried this only with a stand-in for Slack so far.

## PostHog

For companies whose product people can start by themselves. If yours is only sold in a demo, skip this.

**Brings:** when each person signed up, did each setup step, first really used the product, and was last there. The [Signups report](reports.md#signups) is made of it. The first load covers 26 weeks, and after that it is read every few hours.
**Daily totals, if you turn them on:** how often each event happened on each day, and how many different people did it. They are off at first. Tick **Also keep daily totals of every event** where you say what counts. They fill the [Product events report](reports.md#product-events) and need no signup event. Turn them off, and the next sync deletes them.

**Leaves out:** everything else that people do in your product, and always who did what. Emails and PostHog's own IDs become one-way fingerprints at once, so nobody can be read back from them.

1. In PostHog, open **Settings**, then **Personal API keys**, and press **Create personal API key**.
2. Set **Query** to **Read** and leave everything else at **No access**. Limit the key to the one project, if you are offered that.
3. Create it and copy it. It starts with `phx_`. The project key that starts with `phc_` can only send events, so it doesn't work here.
4. In Groundroot, press **Connect** beside PostHog, and paste the key and the address of your project, such as `https://eu.posthog.com/project/12345`.
5. Say what counts: the event for a signup, up to six setup steps, and the event for real use. If your product doesn't send one of them yet, choose **We don't have one yet** and save. Without a signup event, PostHog stays connected and nobody is counted. Without one for real use, the report stops at your setup steps. Pick them later with **Change the steps, or who counts**.
6. Say who doesn't count. Everyone with the email domain of an owner here is left out already. Add other domains, and the addresses of testers. Testers are kept as fingerprints, so the list can't be shown again, only replaced.

If you change what counts or who is left out, all signups are read again by the new rules. Another project needs its own start: disconnect, delete the data, then connect.

Only PostHog's own two addresses work, in the US and the EU. If your company runs PostHog on its own server, or uses another tool, [upload a file](connect-files.md#what-to-export) at **Another product tool**.

## Stripe

**Brings:** the revenue that comes in each month, what of it is new, grown, shrunk and lost, and whether your won deals were billed. It fills [the Revenue report](reports.md#revenue).
**Shares:** which customer has which plan, what it costs each month, since when and until when, and for each invoice the month, the amount without tax and what was paid. The customer's email is used once, to find the company in your CRM, and isn't kept.
**Leaves out:** cards, bank details, addresses, phone numbers and the lines of an invoice. Groundroot doesn't ask for cards or bank details. Stripe sends some of the rest along with each customer and invoice, and Groundroot drops it at once.

1. Sign in to Stripe as an admin or a developer, and open [the API keys page](https://dashboard.stripe.com/apikeys). Look at your live account, not at a sandbox.
2. Press **Create secret key** and choose the permissions yourself. Name it Groundroot. Stripe calls this [a restricted key](https://docs.stripe.com/keys/restricted-api-keys).
3. Set these six to **Read**: Customers, Subscriptions, Invoices, Products, Prices and Coupons. Leave everything else on None.
4. Press **Create key**, copy it, and paste it in Groundroot. It starts with `rk_live_`.

**A key that starts with `sk_` is refused.** It has full access and could move your money. Groundroot doesn't save it.

Good to know:

- **Stripe says what a subscription costs today,** and not what it cost before. So for the months before you connected, new and lost customers are right, and what grew or shrank isn't known. From then on, each month that is over stays as it was.
- **Up to 36 months** of invoices and subscriptions come in.
- **Not in the monthly revenue:** tax, trials, paused subscriptions, and what is billed by use. A discount that ends by itself isn't taken off. A subscription whose price can't be told for a month is left out, and Connections says how many there are. What was billed for it is still in the invoices.
- **A customer belongs to a company** if the domain of their email is the company's in your CRM. The report lists those that don't match.
- We have tried it only with a stand-in for Stripe so far.

If you use another billing tool, [upload a file](connect-files.md#what-to-export) at **Another billing tool**.

## Google BigQuery

Only if your company keeps its customers in a data warehouse and wants Groundroot to read them there. Everything works without one. It is a job for whoever looks after the warehouse.

**Brings:** companies, contacts and deals from the tables you name, each night. They are used like those of a CRM. If a CRM is connected too, its numbers come first.
**Leaves out:** every table that isn't on your list. Groundroot refuses it itself, before a request leaves. This key never writes there.

1. In Google Cloud, pick the project that should pay for the questions, and turn on the **BigQuery API**.
2. Under **Service accounts**, make a new one named Groundroot, with one role on the project: **BigQuery Job User**. Use one of its own, not the one for Google Analytics.
3. Make a key for it, as [above](#1-make-the-service-account-and-its-key), and choose the file in Groundroot, under **Connect** beside Google BigQuery.
4. In BigQuery, share each table with the address that Groundroot shows, as **BigQuery Data Viewer**. Do it for single tables, never for the whole project.
5. In Groundroot, name the tables, such as `harborlane-data.sales.deals`, and press **Show their columns**.
6. Check which column is which, and press **Allow and load**.

Each table needs one row for each company, contact or deal, with an ID that stays the same from night to night. Times without a zone are read in your workspace's time zone, and amounts without a currency are in your workspace's. A row that can't be used is left out and named.

**What it costs:** Google may charge you for each question, once a night for each table. One that would go through more than 10 GB is stopped before it costs anything. A table may have up to 200,000 rows. If yours is larger, make a smaller one for Groundroot.

You can add a table or change the columns at any time. To swap a table that was already read, disconnect, delete the data, and connect again. Records of two tables can't be told apart later.

Other warehouses, such as Snowflake, don't work yet. Save the records as files there, and upload them at **Another CRM**.

## Copy to your BigQuery

Only if your analysts want Groundroot's data next to everything else. Once a day, after the nightly sync, Groundroot copies its own tables into one new dataset. It is off until an owner turns it on. **It hasn't been tried against a real BigQuery yet,** so look at the first copy before anyone builds on it.

**Always goes:** companies, deals and their history, stages, campaigns, daily numbers, searches, and leads and signups without who they are. A deal that is named after a person keeps its name.
**Only if you tick it:** contacts with names and emails, and customer quotes that someone marked safe to use.
**Never goes:** who owns a deal, facts, drafts, transcripts, notes from your CRM, chats with Ask, accounts, keys and the sample company.

1. In Google Cloud, pick the project that should hold the copy, and turn on the **BigQuery API**.
2. Under **Service accounts**, make a new one named Groundroot copy, with one role on the project: **BigQuery User**. It can then make a dataset of its own and fill it. It sees none of your others. Never use an account that Groundroot reads with. It refuses that.
3. Make a key for it, as [above](#1-make-the-service-account-and-its-key).
4. In Groundroot, open **Connections**, go to **Copy to your BigQuery**, and press **Set up the copy**. Choose the file.
5. Name the new dataset, and pick where Google keeps it: the United States or the European Union. Take the place of your other datasets, because Google can't join data across places. It can't be changed later.
6. Tick what else should go, type your password, and press **Turn on the copy**. The first one starts right away.
7. In BigQuery, give your analysts the role **BigQuery Data Viewer** on that dataset. Whoever has it sees all of it, whatever their role is in Groundroot.

Each table is replaced whole, so don't change them there. Your own tables in the same dataset are left alone, but a table of yours with the name of one of ours stops the copy. A table without rows isn't there. Amounts of money are in cents.

**What it costs:** Google doesn't charge for loading. It may charge for storage and for what your analysts ask.

**When you forget a person,** a new copy starts at once. Google keeps old versions of a table for 2 days, the shortest it allows, and its support can bring them back for 7 more. Copies that your analysts made are out of our reach. Ask them.

**If a copy fails,** the last good one stays. Groundroot tries again after 15 minutes, then waits longer each time. Owners see an alert on Home, and the reason under Connections.

**To stop,** press **Turn off the copy**. Groundroot deletes its tables there and then forgets the key. If you choose to keep them, it forgets the key at once, and nobody updates them any more. That includes people who ask to be forgotten. The empty dataset stays, so delete it in BigQuery if you like.

## OpenAI, Anthropic and Perplexity

**Brings:** what their AI models answer to your buyers' questions, once a month. [AI answers](signals.md#ai-answers) says how that works.
**Shares:** the questions on your list, word for word, and nothing else.

You pay the company directly for each question, so use a key with a monthly limit of its own. Connecting asks nothing yet.

1. Make a key:
   - **OpenAI:** on the [OpenAI platform](https://platform.openai.com/api-keys), which is separate from ChatGPT. Make a project named Groundroot, add credit, set a monthly limit, and make a key in that project.
   - **Anthropic:** in the [Claude Console](https://platform.claude.com/settings/keys), which is separate from a Claude subscription. Make a workspace named Groundroot, add credit, set a spend limit, and make a key in it. An admin also has to allow web search in the privacy settings.
   - **Perplexity:** on its [API platform](https://console.perplexity.ai). Add credit, make an API group named Groundroot, and make a key in it.
2. In Groundroot, press **Connect** beside the company, paste the key and press **Connect**.
3. For OpenAI and Anthropic, pick the model. It has to be made for text and able to search the web. Small ones cost much less.
4. Open **Signals, AI answers**, add your questions, and press **Switch on**. You see the likely cost first.

Google isn't offered. Its [terms](https://ai.google.dev/gemini-api/terms) forbid storing and analyzing answers that rest on its search.

## Upload a file

A calendar has [its own steps](#use-a-calendar-file). For everything else, press **Upload a file**, or **Use a file instead**. You pick the file, check which column is which, and import. This is also how ad spend, another CRM and [support tickets](connect-files.md#support-tickets-as-a-file) come in. [Use a file instead of a connection](connect-files.md) has the steps for each tool and what a file must look like.

## The first load

It can take an hour for a large account. You can use Groundroot meanwhile, or close it. Each number shows as soon as it is complete. After that, tools update by themselves every night. **Sync now** gets the newest data at once.

## Change the website or your names

Press **Change website**. If you pick another website, its numbers replace the old ones, because two websites added together would tell you nothing. If you change your names, the search numbers are read again and split anew.

## Data that arrives late

Tools add to days that are over. A key action can be counted days after the visit, and Google Analytics and Search Console need a few days to finish a day. So each update of these two reads the last five days again. If your numbers often change later than that, an owner can open **Data that arrives late** at the tool and pick up to 90 days. It starts with the next update.

A finished week that is already saved doesn't change with it. Its number then shows both what it is now and what it was: see [saved weeks](numbers.md#saved-weeks).

## Who sees your data

- **Cloudflare:** everything, because Groundroot and its database run in your own account there.
- **The tool itself:** it has the data already. It sees that Groundroot asks for it.
- **The makers of Groundroot:** nothing.
- **People in your workspace:** what their role allows. Only owners see the address of the service account, and nobody sees a key.

At each tool you have connected, **Manage** opens **What is shared, and who sees it**. It says the same for that tool. The full list is in [what is stored and who touches it](privacy.md).

## Disconnect, and delete

Press **Manage** at the tool, then **Disconnect**. Then choose:

- **Keep it:** nothing new comes in. What came before stays on every page, and you can connect again later.
- **Delete it:** everything that came from this tool goes away, for everyone. You type the tool's name first, because it can't be undone. Backups made earlier still hold it until they are replaced.

You can also keep it now and press **Delete its data** later.

Groundroot forgets the key at once. The key itself keeps working until you delete it where you made it:

- **HubSpot:** Development, Keys, Service keys.
- **Salesforce:** Setup, External Client App Manager, your app, Delete. If nothing else uses the user you made for it, also deactivate that one.
- **Attio:** Workspace settings, Developers, the three dots next to the token, Delete.
- **Pipedrive:** sign in as the user you made for Groundroot, your name at the top right, Personal preferences, API, and make a new token. That also stops every other tool that uses it. Or switch the user off.
- **Google:** [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), the account, Keys. If several Google tools use the same key, disconnect them all first.
- **Fireflies:** Integrations, Fireflies API.
- **Fathom:** User Settings, API Access.
- **Zoom:** the App Marketplace, your app, Deactivate or Delete.
- **Granola:** Connect, Workspace API keys.
- **Slack notes:** your Slack app, Incoming Webhooks.
- **Outlook calendar:** each person unpublishes their calendar in Outlook, under Shared calendars.
- **Microsoft Teams:** the workflow, in Teams under Workflows.
- **Slack channels:** its Slack app, Basic Information, Delete App.
- **PostHog:** Settings, Personal API keys.
- **Stripe:** the [API keys page](https://dashboard.stripe.com/apikeys), the menu beside the key.
- **Google BigQuery:** [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), the account, Keys.
- **Copy to your BigQuery:** the same place. It is another account than the one that reads.
- **OpenAI, Anthropic, Perplexity:** where you made it, under API keys.

## Replace a key

Make a new key as above. Then press **Manage** at the tool, and **Replace the key**, or **Replace the address** for Slack and Teams. Groundroot tries the new one before it saves it, and the old one works until then. Afterwards, delete the old one in the tool. If several Google tools used it, replace it in each one first.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| A HubSpot key doesn't work | Copy it again, whole. If it was deleted or replaced in HubSpot, make a new one |
| A HubSpot key can't read something | In HubSpot, open the key and add the permission that the message names. Then paste the key again |
| **Your key can't read everything** at HubSpot | Everything else comes in as usual. Open it to see what is missing and which boxes to tick |
| The Salesforce user isn't allowed to read something, or can't see a field | In Salesforce, open the permission set for Groundroot and tick what the message names. Then try again. The key stays the same |
| Salesforce knows the app, but doesn't let it sign in | In the app, open **Policies**. **Run As** must name the user you made, and that user must be active |
| Salesforce's limit for today is used up | It counts all programs of your company together. Groundroot goes on tomorrow. If it happens often, ask your Salesforce admin which program uses so many |
| The Attio token isn't allowed to read something, or could change things | In Attio, open **Workspace settings**, **Developers**, the three dots next to the token, **Edit**. Set the scopes as the message says. The token stays the same |
| **Some numbers need more from Attio** | Everything else comes in as usual. Open it to see which attribute, scope or switch is missing |
| The token doesn't belong to the Pipedrive at this address | A user has another token in every company. Copy the address and the token from the same one |
| Pipedrive didn't accept the API token | Someone made a new one, or the user was switched off. Sign in as that user, copy the token again, and press **Replace the key** |
| That is a secret key with full access | It starts with `sk_`. Make a restricted one in Stripe, as [the steps](#stripe) say |
| The key isn't allowed to read all that is needed | In Stripe, edit the key and set the six permissions to Read |
| **Some numbers need more from Pipedrive** | Everything else comes in as usual. Open it to see which field or right is missing |
| "That isn't the key of a Google service account" | Choose the file that Google downloaded under **Keys**. Other files from Google Cloud look alike, such as the one for an OAuth client |
| A Google API is turned off | Turn on the ones listed [above](#1-make-the-service-account-and-its-key), in the project of the key. Wait a few minutes, then try again |
| Google no longer accepts the key | It was deleted or turned off, or its account was. Make a new key |
| Google says the time is wrong | Try again in a few minutes. If it stays, open an issue: the clock is Cloudflare's, not your computer's |
| Your website isn't in the list | The address of the service account isn't in it yet. Open **The right website isn't here** and follow the steps |
| None of the calendars is shared any more | Someone stopped sharing, or only shares free and busy times. Follow [Share a calendar](#share-a-calendar) again |
| Some calls were left out | The note under the tool names them, and says why. A call that failed is tried again. One without a transcript yet is looked at again for five days |
| Slack doesn't know the address any more | The webhook or the app was removed, or the channel was archived. Add a new webhook and connect again |
| Outlook no longer shows a calendar at this link | The calendar was unpublished, or published again, which makes a new link. Copy the ICS link again |
| The calendar doesn't say who is invited | It is published with too little detail, or Microsoft [leaves guests out](#outlook-calendar). What was there stays until it can be read again |
| Teams no longer accepts notes | The workflow was deleted, turned off, or is open only to people who are signed in. Look at it in Teams under **Workflows**, or make a new one, and connect again |
| Teams is connected, and no note arrives | The workflow took it and couldn't post it. Its latest runs in Teams say why |
| **Late** | Nothing new came in for more than a day. Press **Sync now**. If that fails, the page says why |
| "Updates work, but no new days come in" | Look in the tool. If it has newer days, press **Sync now**. If it has none either, check that it still measures your website, for example after a change to the site. After a quiet time, the note goes away with the next new day |
| **Needs attention** | The tool refused Groundroot. The page says why. Press **Connect again**. Nothing is lost |
| "This was connected through a sign-in service that Groundroot no longer uses" | An early version of Groundroot connected it through another service. Connect it again with a key. Everything that came in before is still here. Also remove the old sign-in from the list of connected apps in the tool |
| "Some of the last update is missing" | The note says what. Press **Sync now**. If the same part is missing again, check that the key may read it |
| Something else | Open **Settings**, then **Health**, and note the error code. Then see [what to do when it's broken](runbook.md) |
