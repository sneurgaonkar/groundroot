# Connect your tools

Everything here happens on the **Connections** page. You need to be an owner. Editors can see the page, but can't change anything on it.

You connect each tool once, for everyone in your workspace. You can start with one and add the others later. If you don't want to connect anything yet, load the sample company in Settings.

## Two ways

| Way | What you need | Who the data passes through |
| --- | --- | --- |
| **A key** (HubSpot, Google, Slack) | Someone who can make a key in that tool. About 5 minutes for HubSpot and Slack, 15 for Google | Nobody else |
| **A file** (every tool but Slack) | An export from the tool | Nobody else |

A key is a long password that a tool makes for one program. Groundroot encrypts it, never shows it again, and sends it only to the tool that made it. Nobody stands in between: no other company sees your sign-ins or your data.

You can change the way later. Your history, the website you picked and your own names stay.

**Never send a key by email or chat,** and delete the downloaded key file once the tool is connected.

## HubSpot

**Brings:** leads, qualified leads, pipeline, won revenue and the history of every deal.
**Shares:** companies, contacts and deals. Contacts' emails are encrypted in your database.

In HubSpot:

1. Open **Development**. You need to be a super admin, or have the "Developer tools access" permission.
2. Open **Keys**, then **Service keys**, and press **Create service key**. Name it Groundroot.
3. Press **Add new scope** and tick exactly these three: `crm.objects.companies.read`, `crm.objects.contacts.read` and `crm.objects.deals.read`. Press **Update**.
4. Press **Create** and confirm. Open the key, press **Show**, then **Copy**.

In Groundroot, press **Connect** beside HubSpot, paste the key and press **Connect**.

This key can only read. If you want Groundroot to change close dates for you, [Clean-up](clean-up.md#let-groundroot-change-close-dates) needs a second one.

To move to a different HubSpot account, disconnect first and choose **Delete it**. Otherwise records of both accounts end up side by side.

## Google Analytics and Search Console

**Analytics brings:** visits and key actions by channel, one total a day. Nothing about single visitors.
**Search Console brings:** clicks and views in Google search, one total a day. Not the searches themselves.

Both use a **service account**: a Google account for a program instead of a person. It sees nothing until you let it into a website. One key works for both tools. It is free, and Google asks for no card.

### 1. Make the service account and its key

1. Open [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts) and sign in. If Google asks for a project, pick one or create one named Groundroot.
2. Turn on what you need. Check each time that your project is picked at the top, then press **Enable**:
   - For Analytics: the [Google Analytics Admin API](https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com) and the [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
   - For Search Console: the [Google Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com).
3. Back under **Service accounts**, press **Create service account**. Name it Groundroot, press **Create and continue**, leave the optional parts empty, and press **Done**.
4. Click the email address of the new account and open **Keys**. Press **Add key**, then **Create new key**. Keep **JSON** and press **Create**. Google downloads a file, and only this once.

### 2. Give the key to Groundroot

Press **Connect** beside the Google tool, choose the file and press **Connect**. Groundroot shows the address of the service account. It ends in `gserviceaccount.com`.

If the other Google tool is connected already, press **Use this key** instead. You don't need the file again.

### 3. Let the address in

**In Google Analytics,** as an Administrator:

1. Open **Admin**. Under **Property**, open **Access Management**.
2. Press **+**, then **Add users**, and paste the address.
3. Untick **Notify new users by email**, keep the role **Viewer**, and press **Add**.

**In Search Console,** as an owner of the website there:

1. Pick your website. Open **Settings**, then **Users and permissions**.
2. Press **Add user** and paste the address.
3. Choose the permission **Restricted**, and press **Add**.

### 4. Pick the website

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

## Slack

**Brings:** a note when a sync fails or a backup is missed, and one when it is fixed.
**Shares:** nothing. Groundroot can only post to the one channel you pick. It can't read messages, or see your channels or people.

1. Open [Slack's app page](https://api.slack.com/apps?new_app=1) and press **Create New App**. Choose **Pick features** and press **Continue**. Name the app Groundroot, choose your workspace, press **Continue** until you can review it, then press **Create**.
2. In the app's menu, open **Incoming Webhooks** and switch **Activate Incoming Webhooks** on.
3. Press **Add New Webhook to Workspace**, pick the channel, and allow it. For a private channel, you have to be in it yourself.
4. Under **Webhook URLs for Your Workspace**, copy the new address.
5. In Groundroot, press **Connect** beside Slack, paste the address, and press **Connect and send a first note**.

A first note arrives in the channel. **Send a test note** posts another one at any time. Everyone in that channel sees the notes. To use another channel, add a second webhook in the same Slack app, and press **Replace the address**.

Treat the address like a password: whoever has it can post to that channel. Slack turns off addresses that it finds in public.

## Upload a file

Press **Upload a file**, or **Use a file instead**. You pick the file, check which column is which, and import. This is also how ad spend and another CRM come in. [Use a file instead of a connection](connect-files.md) has the steps for each tool and what a file must look like.

## The first load

It can take an hour for a large account. You can use Groundroot meanwhile, or close it. Each number shows as soon as it is complete. After that, tools update by themselves every night. **Sync now** gets the newest data at once.

## Change the website or your names

Press **Change website**. If you pick another website, its numbers replace the old ones, because two websites added together would tell you nothing. If you change your names, the search numbers are read again and split anew.

## Who sees your data

- **Cloudflare:** everything, because Groundroot and its database run in your own account there.
- **The tool itself:** it has the data already. It sees that Groundroot asks for it.
- **The makers of Groundroot:** nothing.
- **People in your workspace:** what their role allows. Only owners see the address of the service account, and nobody sees a key.

Under each tool, **What is shared, and who sees it** says the same for that tool. The full list is in [what is stored and who touches it](privacy.md).

## Disconnect, and delete

Press **Disconnect** at the tool. Then choose:

- **Keep it:** nothing new comes in. What came before stays on every page, and you can connect again later.
- **Delete it:** everything that came from this tool goes away, for everyone. You type the tool's name first, because it can't be undone. Backups made earlier still hold it until they are replaced.

You can also keep it now and press **Delete its data** later.

Groundroot forgets the key at once. The key itself keeps working until you delete it where you made it:

- **HubSpot:** Development, Keys, Service keys.
- **Google:** [service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts), the account, Keys. If both Google tools use the same key, disconnect both first.
- **Slack:** your Slack app, Incoming Webhooks.

## Replace a key

Make a new key as above. Then press **Replace the key** at the tool, or **Replace the address** for Slack. Groundroot tries the new one before it saves it, and the old one works until then. Afterwards, delete the old one in the tool. If both Google tools used it, replace it in both first.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| A HubSpot key doesn't work | Copy it again, whole. If it was deleted or replaced in HubSpot, make a new one |
| A HubSpot key can't read something | In HubSpot, open the key and add the permission that the message names. Then paste the key again |
| "That isn't the key of a Google service account" | Choose the file that Google downloaded under **Keys**. Other files from Google Cloud look alike, such as the one for an OAuth client |
| A Google API is turned off | Turn on the ones listed [above](#1-make-the-service-account-and-its-key), in the project of the key. Wait a few minutes, then try again |
| Google no longer accepts the key | It was deleted or turned off, or its account was. Make a new key |
| Google says the time is wrong | Try again in a few minutes. If it stays, open an issue: the clock is Cloudflare's, not your computer's |
| Your website isn't in the list | The address of the service account isn't in it yet. Open **The right website isn't here** and follow the steps |
| Slack doesn't know the address any more | The webhook or the app was removed, or the channel was archived. Add a new webhook and connect again |
| **Late** | Nothing new came in for more than a day. Press **Sync now**. If that fails, the page says why |
| **Needs attention** | The tool refused Groundroot. The page says why. Press **Connect again**. Nothing is lost |
| "This was connected through a sign-in service that Groundroot no longer uses" | An early version of Groundroot connected it through another service. Connect it again with a key. Everything that came in before is still here. Also remove the old sign-in from the list of connected apps in the tool |
| "Some of the last update is missing" | The note says what. Press **Sync now**. If the same part is missing again, check that the key may read it |
| Something else | Open **Health** and note the error code. Then see [what to do when it's broken](runbook.md) |
