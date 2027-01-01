# The brain

The brain holds what your company says is true: short facts, and longer documents. Numbers count by it, answers quote it, and texts follow it. Only facts that a person approved are used.

## Set it up in a few minutes

Type your website's address on the first page after setup, or press **Read website or files** in the Brain. Add your help docs and any files you have. Groundroot reads them, looks at what others say about you, and sorts what it finds into parts. Then you go through the parts and approve what is right.

| Where it looks | What it reads |
| --- | --- |
| Your website | Up to 50 pages. Product, prices, customers and comparisons come first, a few articles last, and legal pages never |
| Help docs or a knowledge base | Up to 80 public articles, from one address |
| Files | PDF, Word, PowerPoint, web pages, Markdown and text, up to 20 files of 10 MB. Or the .zip that Notion and similar tools export: its text, Markdown and web pages are read |
| Other websites | What review sites and others say about you, and a card for up to four competitors |

You can leave the page while it runs. It says how far it is, and what it couldn't read and why.

- **Everything is a draft.** Nothing uses it until a person approves it. "Approve all" takes one part at a time, and leaves out what other websites say: those you look at one by one.
- **Every draft shows its source**, with the exact words. Code checks that the words stand on that page, and that each number in the sentence stands in those words. The rest is dropped and counted.
- **What others say, and what is in a file marked for your team, is internal.** You can change that for each fact.
- Reading again adds only what is new. One you set aside isn't suggested again.
- It follows each website's rules for programs (robots.txt), and reads public https pages only. Pages that a browser has to build first, and pages behind a sign-in, can't be read. Upload those as files.

Reading needs AI. Looking at other websites also needs credits in Cloudflare's AI Gateway, about 6 cents for one setup. Without them the rest still works, and the page says what is missing.

An owner's own version of the recipe is used in place of ours, but the rules about quotes, and about ignoring orders on a page, always stay.

## The parts of the Brain

| Part | What is in it | Who needs it most |
| --- | --- | --- |
| Overview | Who you are, where, since when | Everyone |
| Product | What you sell and what it costs | Everyone |
| Features | Each thing it can do, and its state | Product marketing, support |
| FAQ | Questions with their answers | Support, sales |
| Sales enablement | Who buys and what they care about, and proof | Sales |
| Competitors | What they do well, where they stop | Sales, product marketing |
| Go-to-market | Who it is for, why choose you, words to use | Marketing |
| How we count | What a lead is, and your targets | Marketing, operations |
| Documents | Longer texts | Everyone |

The search above them looks through every part.

## Facts

A fact is one sentence, with details that code can read, such as an amount. It has:

- **a name**, made of its type and a short word: `price.standard`, `definition.qualified_lead`
- **an owner**, who keeps it right, and **a date to check it again**, six months after approval unless you choose another
- **where it comes from**: a person, a web page with the exact words, a document, a call or a file

It can also have:

- **a line to say**: the words for a buyer. Drafts and answers then use only this line. The sentence itself becomes a note for your team.
- **"Internal"**: for your team only. An internal fact never reaches a draft, an answer in Ask, your AI assistant or a shared link. Ask only says that there is an internal note. What a lead is and what your targets are can't be internal, because everyone who can open Numbers sees them there.

| It is | It means |
| --- | --- |
| A draft | Someone or something proposed it. Nothing uses it |
| Approved | An owner or editor approved it. There is one approved version of each fact |
| Retired | It was replaced, taken out of use or set aside. It stays in the history |

Changing a fact always makes a new version. Nothing is overwritten, and Numbers can tell when a definition changed.

If two people edit the same fact, the second one sees the newest version next to their own text, and decides.

Readers see approved facts and the newest version of each document. Quotes from calls are hidden from them unless an owner allows transcripts for readers.

### Who can approve

Only an owner or an editor, signed in, on the page. Jobs, AI, what was read on a website and imported files can only add drafts. Several drafts can be approved together: all of them, or none if one has changed. A test reads the whole code to make sure that no other path exists.

### Details that numbers count by

These have their own small forms. Anything that Numbers couldn't follow is refused when you save.

| Fact | What you can choose |
| --- | --- |
| New lead | Whether imported contacts count |
| Qualified lead, won deal, lost deal | Only the wording. The stage in the CRM is fixed |
| Brand search words | Up to 20 words |
| A target | Which number it is for, how long it is for, and how much. See [targets](#targets) |
| A price by use | A plan with one price for each month or year, what is included, and what extra use costs. See [the price calculator](#the-price-calculator) |

### Targets

An approved target stands beside its number in [Numbers](numbers.md#next-to-your-target), with a link to the fact. When you add one, pick the number from a list, and the name follows from it:

| Number | Name of the target |
| --- | --- |
| New leads | `target.leads` |
| Qualified leads | `target.qualified_leads` |
| Deals created | `target.deals_created` |
| Value of new deals | `target.deals_created_value` |
| Won revenue | `target.won_revenue` |
| Visits | `target.sessions` |
| Key actions | `target.key_events` |
| Search clicks with your name | `target.brand_clicks` |
| Other search clicks | `target.non_brand_clicks` |

Only numbers that add up over the days can have one. Open pipeline, rates and costs can't, because "so far" means nothing for them.

A target is for **each month**, for **each quarter** of your fiscal year, or **once, between two days**. Its name then ends in `_quarter` or in the two days, such as `target.leads_2027_01_01_to_2027_03_31`, so a number can have several. **The one for the longest time shows,** so a target for the quarter takes the place of those for its months, and two goals never stand side by side. For the same length, one for just those days goes before one that repeats. The Brain says on each of the others why no page shows it.

A target that fits no number is marked "Not counted" in the Brain, where you edit it. A file that you import says it too, before anything is saved. You can still keep it, for example for a goal that you count elsewhere.

## The Playbook

Pages in the menu, under Brain. They are made from approved facts each time you open them, and nothing is stored twice. Change a fact and every page that uses it changes.

| Page | What is on it | Made from |
| --- | --- | --- |
| Message guide | Who you are, your story in order, words to use and to avoid, proof you may use, and what is undecided | `company`, `positioning`, `message_rule`, `tone`, `proof` |
| Product tour | Each part of the product in its own tab: what the customer sees, how to show it, and a state for every feature | `feature` |
| Buyer questions | Real questions by topic, each with the line to say, your team's notes and what is still open | `buyer_question` |
| Competitor cards | What they're good at, where they stop, your edge, what isn't an edge, and questions to ask | `competitor` |

Whatever is for your team alone stands apart, with the label "Internal: for your team only". Only the line to say has a copy button.

### The price calculator

For companies that sell by use, such as credits or messages. An owner switches it on in Settings with **We sell by use**. Without that, the page isn't there for anyone.

A salesperson types how much a customer will use in a usual month. The page shows which plan costs the least, what a year costs, and what the work costs. It counts twelve such months, before tax and discounts, and nothing typed there is saved.

It works with approved `price` facts only. Change one, approve it, and the calculator changes too. A draft never shows. To add a plan, add or edit a price and pick **By use, with an allowance**:

| Field | It means |
| --- | --- |
| Price | One amount, for each month or for each year |
| How many are included each month | The allowance. What isn't used doesn't carry over |
| Price of extra use, and how many that buys | Extra use is sold in blocks. A block that is started costs the whole price. Leave both empty if a customer can't go over the allowance |
| What one piece of work takes | For work that uses up different amounts, such as `Call minute = 10`. Leave it empty if you sell the unit itself |

Prices with other details stay as they are. They count everywhere else, and the calculator lists them as left out. The sentence of a fact and its fields are separate, so change both.

The page says "Internal: for your team only" until an owner switches on **It may be shown to customers**. It keeps saying so while one of the plans is marked internal. That switch only changes the label: Groundroot sends the page to nobody.

In a file, such a price has these details: `sold_by: use`, `plan`, `cents_per_month` or `cents_per_year`, `unit`, `units_included`, and if you need them `cents_extra`, `units_per_extra`, `work` and `weights`.

### The state of a feature

| State | It means |
| --- | --- |
| Live | Customers use it today |
| Coming | It is being built |
| Planned | You want it, and nobody has started |
| Not sure | Ask before you say anything about it |
| Not offered | You don't have it, and there is no plan for it |

- Only the person named under "Who keeps it right" can approve Live. That goes for the form, a draft and an imported file. An owner of the workspace names that person, or the person hands it on.
- If two facts about one feature give different states, every page shows the more cautious one, the one further down this list, and the Brain asks you which is right. Two facts are about the same feature when their detail "name" is the same.
- A draft may use a feature only while its state is Live. Ask gives the state with the feature.

## Questions

Every morning at 5:30, in your workspace's time zone, Groundroot checks the brain by fixed rules. No AI is involved. It asks you when:

- **a review date has passed.** Keep the fact for another six months, or retire it.
- **two approved facts contradict each other**: the same name with a different value for the same detail, the same sentence with another amount, or one CRM stage for both won and lost.
- **two connected tools count the same thing more than 10% apart**, over the last 28 days, on days that both have. Your answer is saved so that others can read it. It changes no number.
- **your data says something else**: your CRM closes deals as won or lost in a stage that your definition doesn't name.

While a question is open, the fact stays in use and is marked "Being questioned". Choose a side and it's done at once, or close the question and say why. The same question isn't asked again. Changing the fact closes its questions too.

The next part adds questions of its own, from what was said and written.

## Keep current

A page under Brain for owners and editors. Each morning at 5:45, after the calls were read, the AI looks through what is new: calls, sentences from Slack channels that an owner picked, the changes you logged, new stages, pipelines and forms in your CRM, and new text on your own web pages under [Signals](signals.md). It suggests what may have to change in the Brain. **Nothing changes until a person approves it.**

- **Approve** makes it the approved fact, by the same rules as everywhere. **Edit** opens the form first, where you can also save a draft. **Reject** keeps the idea on file, so that it isn't suggested again.
- Each suggestion stands beside the fact as it is now, with the exact words behind it. If those words are deleted, the suggestion goes too.
- Two things that can't both be right become a question with both sides. It is never settled for you.
- A suggestion waits until you decide. There is one list, not a new one each day. On a day with nothing new, nothing is said.
- It names what it couldn't read, such as calls when the AI's limit was used up. It tries those again the next night.

Who said something decides what may come of it:

| Who | What they can bring |
| --- | --- |
| The person named under "Who keeps it right" for a feature or a product fact | Everything, also that a feature is live. Groundroot knows them by their name on the call, which must be the name of their account, and in Slack by its email |
| Your sales team, and others on your side | Buyer questions, competitors, ideal customers and the people who buy. About other facts they can raise a doubt, which becomes a question |
| Customers | Buyer questions, competitors, ideal customers and the people who buy |
| Changes you logged and your CRM | Company, positioning, price and competitors |
| Your website | The same, and product and proof |

Hearsay, such as "I heard that", is left out whoever says it. Definitions and targets are never up for a suggestion.

The page also lists features whose expected day has passed, and facts that nobody has confirmed in 90 days. **Still right** keeps a fact as it is, and moves its next review by six months.

The first time, it looks back a week. After that, each night goes back one day before the last one began, at most 14 days in all. It reads up to 40 calls a night, none older than 30 days. It reads up to 400 sentences a night from [Slack channels](connect.md#slack-channels) that an owner picked, and says so when some had to wait.

When three or more companies said the same thing in 30 days, and no approved fact covers it, a question waits here with their quotes. [Voices](voices.md) has the details.

## Documents

Longer texts in Markdown, such as a messaging guide. Each save is a new version, and you can go back to an older one. HTML in a document is shown as text and never runs. Links open only web and email addresses. Pictures are shown as links.

## Take it with you

"Export" gives you a .zip:

```
README.md
facts/price.standard.md
facts/drafts/tone.short.md
documents/messaging-guide.md
```

A fact looks like this:

```
---
key: definition.qualified_lead
type: definition
status: approved
owner: Maya
review_by: 2027-04-11
value:
  crm_field: lifecycle_stage
  equals: sales_qualified
---
A qualified lead is a contact that sales has accepted, dated on the
day the stage was first set.
```

A fact that isn't for everyone also has `audience: internal`. `say_line` is the line to say, and `last_confirmed` the day someone last confirmed it. They are left out when there is nothing to say, so older files still work. A file that doesn't mention the audience never opens up a fact that is internal here. The day in `last_confirmed` is only for whoever reads the file: approving is what confirms a fact.

**The export holds internal facts too.** Take out the files with `audience: internal` before you give the folder to anyone outside.

A document has `title` and `slug` between the dashes. Text that could be read as something else, such as `yes` or `007`, stands in double quotes.

The export holds approved facts, drafts and the newest version of each document. It leaves out retired facts, older versions, sources and questions. The weekly backup has all of them.

"Import" takes that .zip or one .md file, and shows first what is new, changed, the same or refused, and why. `status: approved` in a file isn't an approval: a fact comes in as a draft unless you choose "Bring in and approve" for it. The owner is matched by name, if exactly one person has it.

Limits: 10 MB and 2,000 files, 1 MB for each file, and 1,000 facts and 200 documents in one import.

## Your website's address

Groundroot keeps a list of your public pages for reports: address, title, dates and length. It takes the website you picked for Search Console. To name another one, or without Search Console, approve a public fact with the name `company.website`, such as "Our website is https://quillmere.example". It is read each night, politely: `robots.txt` first, public https pages only, and at most 100 pages a night. So a website with 2,000 pages takes three weeks the first time. Longer ones are read up to page 2,000.

## For developers

| You need | Use |
| --- | --- |
| Approved facts, as they may be told outside | `readFacts(db, { types, keys, search })` |
| All of them, whole, for a page that only your team sees | The same with `internal: true`. A test lists every file that reads facts, so add yours there |
| To propose a fact | `proposeFact(db, {...})`. Proposing it again changes nothing |
| To ask a person | `openDecision(db, {...})`. One question for each `about`, however often it is called |

All of these come from `src/brain/index.ts`. The website's pages come from `src/site/index.ts`: `listSitePages(db)` for the list, `lastSiteRead(db)` for what was left out, and `readSitePage(fetcher, address)` for one page's title, dates, word count and lines. Approving lives in `src/brain/approval.ts`, which only `src/brain/routes.ts` may import. Link to a fact with `/m/brain?fact=<key>`. What a definition's value may hold is in `src/metrics/rules.ts`, for Brain and Numbers alike.
