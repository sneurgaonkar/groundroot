# Write a recipe

A recipe tells Write how to make one kind of draft: what to read, what to write and what to check. It is one text file without any code.

**A recipe can only read, think and draft. It can't send, spend or change anything.** It reads approved facts, quotes marked safe to use, and numbers from the Numbers page. Nothing in a recipe can open more than that.

You don't need GitHub to use your own recipe. An owner can change one, or add one, under **Write**. This page is for recipes that ship with Groundroot, for everyone.

## 1. Add a file

Put a text file in `src/recipes/`. Its name is the recipe's short name: small letters, digits and `-`, then `.md`, such as `customer-event.md`. The app finds it by itself.

```text
---
title: Customer event
group: Email
about: An email that gets customers to an event for them.
facts: company, product, persona, positioning
quotes: praise, reason to buy
also: campaign
words: 120 to 220
email: yes
ask:
- What is the event, and when? | Such as a breakfast in Columbus on March 18.
- Who should come? | Their job, and why it is worth their morning.
sections:
- Subject lines | Three to pick from, five words or fewer each.
- Invitation | Under 130 words, with one thing to do.
check:
- The date, the time and the place are right.
- The link to sign up opens.
---
Write to one person who has a full calendar. Say first what they take home from it, then what it is, then when and where.

Use the date, place and names only as the answers give them. If one is missing, leave a blank in square brackets, such as [Address].
```

## 2. Fill in the settings

| Setting | What it does |
| --- | --- |
| `title`, `about` | Its name and one line in the list |
| `group` | `Selling`, `Email`, `Posts and pages`, `Launches and events` or `Customer proof` |
| `facts` | Kinds of approved facts it reads: `company`, `product`, `ideal_customer`, `persona`, `positioning`, `price`, `competitor`, `proof`, `definition`, `target`, `tone`. Your facts about tone are always read |
| `quotes` | Topics of cleared quotes: `reason to buy`, `objection`, `price`, `competitor`, `timing`, `missing feature`, `praise`. Leave the line out for none |
| `numbers` | Up to six numbers with their time, such as `qualified_leads last_quarter`. The names are in `src/metrics/types.ts`. The times are `last_week`, `last_month`, `last_quarter` and `last_90_days`. Leave the line out for none |
| `also` | `campaign` lets the person pick a campaign. `company` lets them name a company from the CRM. `changes` adds the last 30 days of logged changes |
| `words` | The length of the whole draft |
| `email` | `yes` adds the reminder about a postal address and a way to opt out. Every recipe in the group `Email` that ships has it, and no other one |
| `ask` | Up to three short questions, each with a hint after the `\|`. The person may leave any of them empty |
| `sections` | The headings of the draft, in order, with what goes under each |
| `check` | What a person looks at before they use the draft |

Below the second `---`, say in plain words how to write it.

## 3. Make it good

- Say who reads the result, and what they are doing at that moment.
- Give each part one job, and say how long it is.
- Name the clichés you don't want.
- Say what to do when something is missing: leave a blank in square brackets.
- Never ask for statistics, results or customer names. If the facts have none, the draft can't either.
- No real companies or people in examples.

## 4. Try it

Run `npm run dev`, open **Write** and pick your recipe. If something is wrong with the file, the command stops and says what. Without AI, you see the outline with the facts beside it.

Then add a sample request to `CASES` in `evals/write-cases.ts`, and run `npm run evals`. It says which recording is missing. [Checking the AI](ask.md#checking-the-ai) shows how to make one.

Send the pull request to `dev`. Read the draft that the AI made with the sample company, and say in the pull request what you would still change in it.
