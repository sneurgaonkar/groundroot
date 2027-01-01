# Install Groundroot

**This is an alpha.** Look around with the made-up company, or use a test account. Please don't put real customer data in it yet.

One command puts Groundroot into your own Cloudflare account. It asks a few questions, makes the secret keys for you and, if you like, puts [the user guide](guide/README.md) on an address of its own. Plan 30 minutes. You need a computer and its terminal: Terminal on a Mac, or WSL on Windows.

## Before you start

1. **A Cloudflare account on the Workers Paid plan,** $5 a month. The free plan is fine for a look around with the sample company. It's too small for syncing real data.
2. **R2, Cloudflare's file storage, turned on.** In Cloudflare, open R2 and turn it on. It costs nothing under 10 GB, but Cloudflare asks for a payment method first. If you skip this, the install stops.
3. **Node 22.12 or newer,** from [nodejs.org](https://nodejs.org).
4. **A password manager,** for the two keys that the installer makes.
5. **An authenticator app on your phone.** It shows the six-digit codes for two-step sign-in, which every owner and editor needs. Many password managers have one built in.
6. **If you want your own address,** such as `groundroot.example.com`, your domain has to be in the same Cloudflare account. Without one, you get a free address that ends in `workers.dev`.

Install only one Groundroot per Cloudflare account. Two in one account can end up using the same storage or backup job.

## Install

This is the line:

```sh
curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash
```

1. Open the terminal, paste the line and press Enter.
2. Your browser opens Cloudflare. Sign in and press **Allow**.
3. Type the address for the app, or press Enter for a free one.
4. Say whether you want the user guide as a public website too. If so, type its address, such as `docs.example.com`, or press Enter for a free one. It holds nothing about your company.
5. Wait a few minutes. At the end you see the address of your Groundroot and your setup code. A brand new address can take a few minutes to start working.
6. **Save both keys** from the file `.groundroot/keys.txt` in your home folder in your password manager.
7. Open the address, enter the setup code and create your account.
8. Set up two-step sign-in: type your password again, scan the picture with your authenticator app, and type the code it shows. Nothing else opens before that.
9. **Save the ten backup codes** in your password manager or on paper. Each one gets you in once without your phone. Groundroot shows them only now.
10. Give it your website to build your knowledge base, or look around the sample company first.

The two keys:

| Name in the file | What it is |
| --- | --- |
| `SETUP_CODE` | You type it once, to create the first account. It stops strangers from doing that before you |
| `ENCRYPTION_SECRET` | It protects saved keys and backups. **Keep it safe.** Nobody can recover it, and without it saved keys and backups can't be opened |

If something stops halfway, run the same line again. It goes on with the same keys and never deletes data. An address that already leads to something else is taken only after you type the word "replace".

### Without questions

For a script, or if you'd rather read the code first:

```sh
git clone https://github.com/sneurgaonkar/groundroot.git
cd groundroot
npm ci
npm run put-online -- --yes --domain groundroot.example.com --docs docs.example.com
```

`--yes` asks nothing. `--domain free` and `--docs free` use free addresses, and `--no-docs` leaves the docs out. Sign in first with `npx wrangler login`, or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The token needs, under Account: Workers Scripts, D1, Queues, Workers R2 Storage and Vectorize (Edit), and Account Settings (Read). For your own address, add under Zone: Workers Routes (Edit) and Zone (Read).

### The Deploy button

A button that does all this in the browser, without a terminal, comes once a full install with it has passed on a clean account.

## After the install

- Invite a second owner. If the only owner forgets their password, there's no way back in yet. If they lose their phone and their backup codes, [the way back](runbook.md#i-lost-my-phone) goes through your Cloudflare account.
- Turn on two-step sign-in for GitHub and Cloudflare. Whoever controls those accounts controls the app.
- Keep the folder `.groundroot`. It holds your keys and choices, and [upgrading](upgrade.md) uses them.
- **Only with the Deploy button:** in your GitHub copy, open **Settings, Actions, General** and tick **Allow GitHub Actions to create and approve pull requests**. New versions then arrive ready to merge. Without it, you get an issue with a link instead.
- **Only with the Deploy button:** in Cloudflare, open the Worker, then **Settings, Build, Branch control**, and make sure **Enable Preview Builds** is off. Otherwise every update offered to you also starts a test build, which will fail.
- Point a free uptime checker at your address followed by `/healthz`. An app can't tell you that it's down.

## Search by meaning

Voices and Ask can find other ways to say the same thing. For that, the build makes a search index in Cloudflare, called Vectorize. If the build isn't allowed to, everything else still works and the search goes by words.

To turn it on later, open **My Profile, API Tokens** in Cloudflare, edit the token that this Worker's builds use, and add **Vectorize: Edit** under Account. Then run the build again. The index fills by itself over the next nights.

## The docs website

`npm run docs` makes the guide and the detailed pages as plain web pages, in `dist/docs`. `npm run docs -- --deploy --domain docs.example.com` puts them online. They are files only: no code, no cookies, no data, and no connection to your app. To take them away, delete the Worker `groundroot-docs` in Cloudflare.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The build says that file storage (R2) isn't turned on | Turn on R2 in Cloudflare, then run the build again |
| "Cloudflare refused, because the key used for this deploy isn't allowed to do that" | In Cloudflare, open **My Profile, API Tokens** and edit the token that this Worker's builds use. Under Account, add **D1: Edit**, **Queues: Edit**, **Workers Scripts: Edit** and **Workers R2 Storage: Edit**. Then run the build again |
| "The search by meaning isn't set up" in the build | Nothing is broken. See [Search by meaning](#search-by-meaning) |
| The name is already taken when you try again | A failed try leaves an empty Worker with that name. Choose another name, or delete the empty Worker first. Delete it only if you're sure it's the failed one |
| "Groundroot is missing its encryption password" | Open the Worker's **Settings, Variables and Secrets** and add a secret named `ENCRYPTION_SECRET` with at least 32 characters |
| "already leads to something else" | That address is in use. Pick another one, or type "replace" if it may go |
| "isn't on a domain that Cloudflare looks after" | Add the domain to your Cloudflare account first, or use the free address |
| "There is already a Groundroot database in this account" | An earlier install left its data. Paste the `ENCRYPTION_SECRET` from that time |
| Anything else | See [the runbook](runbook.md), or ask in [Discussions](https://github.com/sneurgaonkar/groundroot/discussions) |

With the command, run it again. With the Deploy button, open the Worker in Cloudflare, then **Deployments**, then the failed build, and choose to retry it.
