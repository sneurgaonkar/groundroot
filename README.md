# Groundroot

An open-source home for a go-to-market team: its numbers, its company knowledge, its customers' words, and the everyday work built on them.

It is being built for US B2B companies of about 5 to 300 people, where one or two marketers or RevOps people run many tools and have no engineer to help. The goal is that a marketer who has never opened a terminal can install it in their own Cloudflare account and connect their tools by following short steps.

## Status

**Alpha. Don't use it with real customer data yet.** [Version 0.1.0](CHANGELOG.md) is the first release. It is tested with the made-up company, and with test accounts of HubSpot, PostHog, Google Analytics and Search Console. The other connections still need a try with a real account. An outside security test and a few companies trying it out come before we call it ready.

## Install it

One line in a terminal puts Groundroot into your own Cloudflare account. It asks for an address, makes the keys and, if you like, puts the docs on an address such as `docs.example.com` too. You need [Node](https://nodejs.org) and a Cloudflare account with R2 turned on.

```sh
curl -fsSL https://raw.githubusercontent.com/sneurgaonkar/groundroot/main/install.sh | bash
```

[Install](docs/install.md) has each step. Run the same line again to upgrade. A Deploy button, for people who don't want a terminal, comes once a full install with it has passed on a clean account.

## Ask it from your own AI assistant

Connect Claude, ChatGPT or another assistant to your Groundroot, and ask it "How many new leads did we get last week?" or "What should I know before today's meetings?". You sign in once and press **Allow**. It reads what you may read, and can't change anything. An owner turns this on first. It is built to what each maker says, and nobody has tried it with a real account yet. [How to connect, and ten questions to start with](docs/assistant.md).

## How to help now

What helps most right now:

- **Ideas.** Read [the plan](docs/plan.md) and tell us what's missing or wrong.
- **Setup stories.** Tell us where you got stuck setting up a tool like this.
- **Doc fixes.** Anything unclear or misspelled.

## What it does, and how to use it

[The guide](docs/guide/README.md) is short and needs no technical knowledge. Start with [what Groundroot is, and what you get from it](docs/guide/what-it-is.md), [your first hour](docs/guide/get-started.md) or [where to start in your job](docs/guide/by-role.md). The same pages are in the app, under **Help**.

## Run it on your laptop

You need [Node](https://nodejs.org), in the version named in `.nvmrc`. You don't need a Cloudflare account, a connection account or an AI key.

```sh
git clone --branch dev https://github.com/sneurgaonkar/groundroot.git
cd groundroot
npm ci
npm run setup
npm run dev
```

`npm run setup` makes a local database, writes throwaway secrets and loads Quillmere Shifts, the made-up company. `npm run dev` prints an address to open and a test account for each role. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## What's in it

| Part | What it has |
| --- | --- |
| See it all in one place | Home, connections, numbers, the brain (approved company facts) and a question box |
| Know why | What customers say on calls, and a weekly review |
| Do the work | Account pages, meeting briefs, drafts and campaigns |
| Keep it running | Signals, CRM clean-up with approval, and simple automations |

## Help build Groundroot

Groundroot is an open-source home for a marketing and sales team's
numbers, knowledge and customer conversations. You're welcome here
whether you write code or not.

- Marketers and RevOps people: try the sample company, tell us where you
  got stuck, or write a recipe. A recipe is a text file. No code.
- Developers: add a connector or a module. Each one is a single folder
  with a template to copy.
- Everyone: fix a doc, or answer a question in Discussions.

Start with an issue labeled "good first issue", and read
CONTRIBUTING.md before you open a pull request. Pull requests go to
the `dev` branch.

One person maintains this beside a job. Expect a first reply within a
week.

## More

- [The plan](docs/plan.md) and [what's new](CHANGELOG.md)
- [Connect your tools](docs/connect.md): what each one shares, and how to stop it
- [Install](docs/install.md), [upgrade](docs/upgrade.md), [restore](docs/restore.md) and [what to do when it's broken](docs/runbook.md)
- [What the numbers mean](docs/numbers.md)
- [The website, paid media, pipeline and funnel reports](docs/reports.md)
- [The weekly review](docs/weekly-review.md): how it is made, approved and shared
- [The leadership summary](docs/leadership-summary.md): one page a month for leaders and the board
- [How fast it is at full size](docs/load-test.md)
- [Accounts, and a brief before each meeting](docs/accounts.md)
- [Follow-ups](docs/follow-ups.md): who waits to hear from you
- [Bring in your calls](docs/calls.md): consent, matching, and how long they stay
- [Ask a question, and what the AI may do](docs/ask.md)
- [Connect your own AI assistant, such as Claude or ChatGPT](docs/assistant.md): sign in once, and ask it about your numbers
- [Clean up your CRM](docs/clean-up.md)
- [Automations](docs/automations.md)
- [Write first drafts from your facts](docs/write.md)
- [What customers say on calls](docs/voices.md)
- [What the brain is, and who can approve](docs/brain.md)
- [Plan campaigns](docs/campaigns.md), and [watch pages and active companies](docs/signals.md)
- [Your data on one page](docs/privacy-one-page.md), [all the details](docs/privacy.md), and [what could go wrong](docs/threat-model.md)
- [Decisions we'd rather not undo](docs/decisions/0001-wrangler.md), one short note each
- [How to contribute](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md)
- [Where to ask what](SUPPORT.md)
- [How to report a security problem](SECURITY.md)

## License

Groundroot is under the [MIT license](LICENSE). The code of conduct has its own license, named at the end of that file. Packages that ship in the app keep theirs, listed in [the notices](THIRD_PARTY_NOTICES.md).
