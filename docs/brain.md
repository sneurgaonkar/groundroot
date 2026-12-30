# The brain

The brain holds what your company says is true: short facts, and longer documents. Numbers count by it, answers quote it, and texts follow it. Only facts that a person approved are used.

## Facts

A fact is one sentence, with details that code can read, such as an amount. It has:

- **a name**, made of its type and a short word: `price.standard`, `definition.qualified_lead`
- **an owner**, who keeps it right, and **a date to check it again**, six months after approval unless you choose another
- **where it comes from**: a person, a web page with the exact words, a document, a call or a file

| It is | It means |
| --- | --- |
| A draft | Someone or something proposed it. Nothing uses it |
| Approved | An owner or editor approved it. There is one approved version of each fact |
| Retired | It was replaced, taken out of use or set aside. It stays in the history |

Changing a fact always makes a new version. Nothing is overwritten, and Numbers can tell when a definition changed.

If two people edit the same fact, the second one sees the newest version next to their own text, and decides.

Readers see approved facts and the newest version of each document. Quotes from calls are hidden from them unless an owner allows transcripts for readers.

### Who can approve

Only an owner or an editor, signed in, on the page. Jobs, AI, website suggestions and imported files can only add drafts. A test reads the whole code to make sure that no other path exists.

### Details that numbers count by

These have their own small forms. Anything that Numbers couldn't follow is refused when you save.

| Fact | What you can choose |
| --- | --- |
| New lead | Whether imported contacts count |
| Qualified lead, won deal, lost deal | Only the wording. The stage in the CRM is fixed |
| Brand search words | Up to 20 words |
| A target | A whole number or an amount in dollars, for each month |

## Questions

Every morning at 5:30, in your workspace's time zone, Groundroot checks the brain by fixed rules. No AI is involved. It asks you when:

- **a review date has passed.** Keep the fact for another six months, or retire it.
- **two approved facts contradict each other**: the same name with a different value for the same detail, the same sentence with another amount, or one CRM stage for both won and lost.
- **two connected tools count the same thing more than 10% apart**, over the last 28 days, on days that both have. Your answer is saved so that others can read it. It changes no number.
- **your data says something else**: your CRM closes deals as won or lost in a stage that your definition doesn't name.

While a question is open, the fact stays in use and is marked "Being questioned". Choose a side and it's done at once, or close the question and say why. The same question isn't asked again. Changing the fact closes its questions too.

One rule isn't here yet: "three or more companies said the same thing in 30 days". It needs the analysis of calls that comes with release 2.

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

A document has `title` and `slug` between the dashes. Text that could be read as something else, such as `yes` or `007`, stands in double quotes.

The export holds approved facts, drafts and the newest version of each document. It leaves out retired facts, older versions, sources and questions. The weekly backup has all of them.

"Import" takes that .zip or one .md file, and shows first what is new, changed, the same or refused, and why. `status: approved` in a file isn't an approval: a fact comes in as a draft unless you choose "Bring in and approve" for it. The owner is matched by name, if exactly one person has it.

Limits: 10 MB and 2,000 files, 1 MB for each file, and 1,000 facts and 200 documents in one import.

## Suggestions from your website

Enter your address, and Groundroot reads that page and up to four more that it links to, such as prices or customers. It needs AI to be set up. It follows the website's rules for programs (robots.txt), and reads public https pages only.

Each suggestion must quote the page word for word, and its numbers must stand in that quote. Code checks both and drops the rest. What is left are drafts. One you set aside isn't suggested again.

An owner's own version of the recipe is used in place of ours, but the rules about quotes, and about ignoring orders on a page, always stay.

## For developers

| You need | Use |
| --- | --- |
| Approved facts | `readFacts(db, { types, keys, search })` |
| To propose a fact | `proposeFact(db, {...})`. Proposing it again changes nothing |
| To ask a person | `openDecision(db, {...})`. One question for each `about`, however often it is called |

All three come from `src/brain/index.ts`. Approving lives in `src/brain/approval.ts`, which only `src/brain/routes.ts` may import. Link to a fact with `/m/brain?fact=<key>`. What a definition's value may hold is in `src/metrics/rules.ts`, for Brain and Numbers alike.
