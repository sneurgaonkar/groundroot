# Connect Salesforce

Your accounts, contacts, leads and opportunities come in each night, with the history of every opportunity. Groundroot signs in as a user of its own who can only read. A Salesforce admin sets this up once, in about 20 minutes.

## What you can do with it

- See leads, qualified leads, pipeline and won revenue
- See what moved your pipeline, and which close dates slipped
- Count a person once, also after a lead became a contact
- See who waits for an answer, if you let it note emails, calls and meetings
- Keep the history from files that you uploaded before

## Before you start

- You need to be an **owner** in Groundroot and an **admin** in Salesforce.
- Your edition needs the API: Enterprise, Unlimited, Performance or Developer. Professional can add it. With another edition, use a file.
- Your company needs a free **Salesforce Integration** license. Most have some: look in **Setup**, **Company Information**.

## Do it

### 1. Make a user that only programs use

1. In Salesforce, open **Setup**, then **Users**, and press **New User**.
2. At **User License** pick **Salesforce Integration**. At **Profile** pick **Minimum Access - API Only Integrations**.
3. Name it Groundroot, give it an email you can read, and press **Save**.
4. Open the user. At **Permission Set License Assignments** press **Edit Assignments**, tick **Salesforce API Integration**, and press **Save**.

### 2. Let it read, and nothing else

1. In **Setup**, open **Permission Sets** and press **New**. Name it Groundroot read only. At **License** pick **Salesforce API Integration**, and press **Save**.
2. Open **Object Settings**, then **Accounts**, and press **Edit**.
3. Tick **Read** and **View All Records**. Leave the boxes for creating, editing and deleting empty.
4. Further down, tick **Read Access** for the fields in the table below. A field without a box is always open. Press **Save**.
5. Do the same for **Contacts**, **Leads** and **Opportunities**.
6. Press **Manage Assignments**, then **Add Assignment**, and add the user Groundroot.

| For | Fields to tick |
| --- | --- |
| Accounts | Website, Employees, Industry |
| Contacts | Account Name, Email, Lead Source |
| Leads | Email, Lead Source, Converted, Converted Date, Converted Contact |
| Opportunities | Account Name, Amount, Close Date, Lead Source, Stage, Opportunity Owner, Closed, Won |

If you want emails, calls, meetings and tasks too, open **System Permissions**, press **Edit**, and tick **Access Activities**.

### 3. Make the app

1. In **Setup**, open **External Client App Manager** and press **New External Client App**.
2. Name it Groundroot and enter your email. Leave **Distribution State** on **Local**.
3. Open **API (Enable OAuth Settings)** and tick **Enable OAuth**. As **Callback URL**, enter the address of your own Salesforce. Nothing uses it.
4. Pick one scope only: **Manage user data via APIs (api)**.
5. Tick **Enable Client Credentials Flow**, and press **Create**.
6. Open **Policies** and press **Edit**. Under **OAuth Policies**, tick **Enable Client Credentials Flow**. At **Run As**, enter the username of the user Groundroot. Press **Save**.

### 4. Connect it here

1. In the app, open **Settings**, then **OAuth Settings**, and press **Consumer Key and Secret**. Salesforce may ask who you are.
2. In Groundroot, open **Connections** and press **Connect** beside Salesforce.
3. Paste the **consumer key**, the **consumer secret** and the address of your Salesforce from the browser. Press **Connect**.

A new app can take 10 minutes until it works.

## When you used files before

Groundroot knows each record by Salesforce's own ID, so the history goes on.

- **Files under Salesforce:** press **Connect**. That's all.
- **Files or a Google Sheet under Another CRM:** do the same. If every record there comes from this Salesforce, Groundroot moves them to Salesforce with all their history. It no longer reads the sheet then. Don't delete them first. If records of another tool are among them, both stay, and Salesforce counts.

## If something is in the way

- **It says that a permission or a field is missing.** The message names it. Tick it in the permission set, press **Save**, and try again.
- **The numbers look too low.** Then the user sees only some records, and Salesforce doesn't say so. Check that **View All Records** is ticked for all four.
- **It doesn't let the app sign in.** Look at **Policies** in the app again. Most often, **Run As** is empty, or the user isn't active.
- **Your company changed its name in Salesforce.** Its address changed too. Press **Replace the key** and paste the new address.

## Good to know

- **Groundroot changes nothing in Salesforce.** [Clean-up](clean-up.md) lists what it finds, and you fix it in Salesforce. Changing close dates from here works only for HubSpot.
- A lead counts on the day it came in. It counts as qualified on the day it was converted.
- A closed opportunity counts on its close date, as in Salesforce's own reports.
- Groundroot sees earlier owners of an opportunity only if your company tracks that field. Otherwise it notes a new owner from the next night on.
- Notes, the text of emails, and emails that Einstein Activity Capture shows don't come in. Campaigns don't either.
- Salesforce has no standard field for a guest who missed a meeting, so [Follow-ups](accounts.md) can't list them.
- To end it for good, press **Disconnect** here. Then delete the app in Salesforce.

## More

- [Connect your tools](connections.md)
- [Use a file instead](../connect-files.md)
- [Who sees your data](../privacy.md)
