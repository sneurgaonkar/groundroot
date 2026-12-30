# Connect your tools

Everything here happens on the **Connections** page. You need to be an owner. Editors can see the page, but can't change anything on it.

You can start with one tool and add the others later. If you don't want to connect anything yet, load the sample company in Settings.

## Three ways

| Way | What you need | Who the data passes through |
| --- | --- | --- |
| **Connect** | Your own sign-in to HubSpot, Google or Slack | Corsair, the connection platform |
| **Paste a key** (HubSpot only) | A HubSpot admin who can make a key | Nobody else |
| **Use a file** (every tool but Slack) | An export from the tool | Nobody else |

You can change the way later. Your history, the website you picked and your own names stay.

**What is Corsair?** A company that handles sign-ins to other tools, so that you don't have to set up an app with HubSpot, Google and Slack yourself. The first time, you make an account there and paste one key. The page lists the steps. After that, connecting a tool is a normal sign-in.

The sign-in page shows Corsair's name, not Groundroot's. It also asks for more than Groundroot uses, such as the right to edit. Groundroot has its own short list of what it may ask for, and refuses everything else.

## HubSpot

**Brings:** leads, qualified leads, pipeline, won revenue and the history of every deal.
**Shares:** companies, contacts and deals. Contacts' emails are encrypted in your database.

To sign in, press **Connect** and follow the steps. Use an account that can see all your deals. Groundroot only gets what that person can see.

To use a key instead, press **Paste a key instead**. In HubSpot:

1. Open **Development**. You need to be a super admin, or have the "Developer tools access" permission.
2. Open **Keys**, then **Service keys**, and press **Create service key**. Name it Groundroot.
3. Press **Add new scope** and tick exactly these three: `crm.objects.companies.read`, `crm.objects.contacts.read` and `crm.objects.deals.read`. Press **Update**.
4. Press **Create** and confirm. Open the key, press **Show**, then **Copy**, and paste it in Groundroot.

To move to a different HubSpot account, disconnect first and choose **Delete it**. Otherwise records of both accounts end up side by side.

## Google Analytics

**Brings:** visits and key actions by channel, one total a day.
**Shares:** totals only, and the names of your properties so that you can pick one. Nothing about single visitors.

Press **Connect**, sign in, then pick the website.

## Google Search Console

**Brings:** clicks and views in Google search, one total a day.
**Shares:** totals only, and the list of your websites. Not the searches themselves.

Press **Connect**, sign in, and pick the website. Then enter your own names: the words that mean someone was already looking for you, such as your company and product names, and common misspellings. Groundroot uses them to tell those searches from all the others.

Google shows these numbers two to three days late. That is normal.

## Ad spend, or another CRM

These come from files. See below.

## Upload a file

Press **Upload a file**, or **Use a file instead**. You pick the file, check which column is which, and import. [Use a file instead of a connection](connect-files.md) has the steps for each tool and what a file must look like.

## Slack

**Brings:** a note when a sync fails or a backup is missed, and one when it is fixed.
**Shares:** the names of your channels. Groundroot reads no messages.

Press **Connect**, sign in, and pick a channel. Then press **Send a test note** to see that it works. Everyone in that channel sees the notes.

## The first load

It can take an hour for a large account. You can use Groundroot meanwhile, or close it. Each number shows as soon as it is complete. After that, tools update by themselves every night. **Sync now** gets the newest data at once.

## Change the website or your names

Press **Change website**. If you pick another website, its numbers replace the old ones, because two websites added together would tell you nothing. If you change your names, the search numbers are read again and split anew.

## Who sees your data

- **Cloudflare:** everything, because Groundroot and its database run in your own account there.
- **Corsair:** the sign-ins you make through it, and the data of those tools on its way to you. It may keep a copy. It sees nothing of a tool you connect with a key or a file.
- **The makers of Groundroot:** nothing.
- **People in your workspace:** what their role allows.

Under each tool, **What is shared, and who sees it** says the same for that tool. The full list is in [what is stored and who touches it](privacy.md).

## Disconnect, and delete

Press **Disconnect** at the tool. Then choose:

- **Keep it:** nothing new comes in. What came before stays on every page, and you can connect again later.
- **Delete it:** everything that came from this tool goes away, for everyone. You type the tool's name first, because it can't be undone. Backups made earlier still hold it until they are replaced.

You can also keep it now and press **Delete its data** later.

To end the access on the other side as well, remove Corsair from the connected apps in HubSpot, Google or Slack. If you pasted a key, delete the key in HubSpot.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "The sign-in link has expired" | Press **Get a new link**. A link works for about 10 minutes |
| "We don't see a finished sign-in yet" | Finish it in the other tab, then press **I've signed in, continue** |
| The key doesn't work | Copy it again, whole. If it was deleted or replaced in HubSpot, make a new one |
| The key can't read something | In HubSpot, open the key and add the permission that the message names. Then paste the key again |
| Your website isn't in the list | You signed in with an account that can't see it. Ask for access in Google, or press **Disconnect** and connect with another account |
| **Late** | Nothing new came in for more than a day. Press **Sync now**. If that fails, the page says why |
| **Needs attention** | The tool refused Groundroot, often because a password or a person's access changed. Press **Connect again**. Nothing is lost |
| "Some of the last update is missing" | The note says what. Press **Sync now**. If the same part is missing again, check that your account can see it in the tool |
| "We couldn't end the access on the other side" | Groundroot has stopped reading. Press **Disconnect** again in a few minutes, or remove the access in the tool itself |
| Something else | Open **Health** and note the error code. Then see [what to do when it's broken](runbook.md) |
