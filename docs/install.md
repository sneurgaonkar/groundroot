# Install Groundroot

**Not yet, please.** Groundroot is an alpha. There is no Deploy button yet, and you shouldn't put real customer data in it. This page is written now so that testers can follow it and tell us where it's unclear.

Plan 30 minutes. You don't need a terminal. **Use a computer, not a phone:** part of Cloudflare's form is cut off on small screens.

## Before you start

1. **A free GitHub account.** Your copy of the app's code lives there.
2. **A Cloudflare account on the Workers Paid plan,** $5 a month. The free plan is fine for a look around with the sample company. It's too small for syncing real data.
3. **R2, Cloudflare's file storage, turned on.** In Cloudflare, open R2 and turn it on. It costs nothing under 10 GB, but Cloudflare asks for a payment method first. If you skip this, the install stops.
4. **Two passwords you make up,** saved in your password manager:

| Name on the form | What it is |
| --- | --- |
| `SETUP_CODE` | At least 12 characters. You type it once, to create the first account. It stops strangers from doing that before you |
| `ENCRYPTION_SECRET` | At least 32 characters. It protects saved keys and backups. **Keep it safe.** Nobody can recover it, and without it saved keys and backups can't be opened |

5. **An authenticator app on your phone.** It shows the six-digit codes for two-step sign-in, which every owner and editor needs. Many password managers have one built in.

Install only one Groundroot per Cloudflare account. Two in one account can end up using the same storage or backup job.

## Install

1. Press the Deploy button in the README of the latest release. It arrives once a full install has passed on a clean account.
2. Sign in to Cloudflare, and connect your GitHub account when asked.
3. **Tick "Create private Git repository".** It's off by default, and your copy should be private.
4. Keep the suggested names, or choose your own. Type your two passwords.
5. Press the button to create and deploy. The first build takes a few minutes.
6. Open the address that Cloudflare shows, such as `https://groundroot.your-name.workers.dev`. A brand new address can take a few minutes to start working.
7. Enter the setup code and create your account.
8. Set up two-step sign-in: type your password again, scan the picture with your authenticator app, and type the code it shows. Nothing else opens before that.
9. **Save the ten backup codes** in your password manager or on paper. Each one gets you in once without your phone. Groundroot shows them only now.
10. Give it your website to build your knowledge base, or look around the sample company first.

## After the install

- Invite a second owner. If the only owner forgets their password, there's no way back in yet. If they lose their phone and their backup codes, [the way back](runbook.md#i-lost-my-phone) goes through your Cloudflare account.
- Turn on two-step sign-in for GitHub and Cloudflare. Whoever controls those accounts controls the app.
- In your GitHub copy, open **Settings, Actions, General** and tick **Allow GitHub Actions to create and approve pull requests**. New versions then arrive ready to merge. Without it, you get an issue with a link instead.
- In Cloudflare, open the Worker, then **Settings, Build, Branch control**, and make sure **Enable Preview Builds** is off. Otherwise every update offered to you also starts a test build, which will fail.
- Point a free uptime checker at your address followed by `/healthz`. An app can't tell you that it's down.

## Search by meaning

Voices and Ask can find other ways to say the same thing. For that, the build makes a search index in Cloudflare, called Vectorize. If the build isn't allowed to, everything else still works and the search goes by words.

To turn it on later, open **My Profile, API Tokens** in Cloudflare, edit the token that this Worker's builds use, and add **Vectorize: Edit** under Account. Then run the build again. The index fills by itself over the next nights.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The build says that file storage (R2) isn't turned on | Turn on R2 in Cloudflare, then run the build again |
| "Cloudflare refused, because the key used for this deploy isn't allowed to do that" | In Cloudflare, open **My Profile, API Tokens** and edit the token that this Worker's builds use. Under Account, add **D1: Edit**, **Queues: Edit**, **Workers Scripts: Edit** and **Workers R2 Storage: Edit**. Then run the build again |
| "The search by meaning isn't set up" in the build | Nothing is broken. See [Search by meaning](#search-by-meaning) |
| The name is already taken when you try again | A failed try leaves an empty Worker with that name. Choose another name, or delete the empty Worker first. Delete it only if you're sure it's the failed one |
| "Groundroot is missing its encryption password" | Open the Worker's **Settings, Variables and Secrets** and add a secret named `ENCRYPTION_SECRET` with at least 32 characters |
| Anything else | See [the runbook](runbook.md), or ask in [Discussions](https://github.com/sneurgaonkar/groundroot/discussions) |

To run a build again, open the Worker in Cloudflare, then **Deployments**, then the failed build, and choose to retry it.
