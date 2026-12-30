# Voices

What customers say on calls, in their own words, by topic.

## How it works

Each night, after the syncs, the AI reads the new calls. It only points at lines. The words you see are copied from the call by code, so a quote can't be made up. "Read new calls now" does the same at once. If a night or a whole week is missed, the next nights go on where it stopped, up to 60 calls each night.

Only calls where someone confirmed that the people on them agreed are read.

| Topic | What is in it |
| --- | --- |
| Reason to buy | What made them look for something new |
| Objection | A doubt or a worry |
| Price | Cost, budget, discounts, how prices are shown |
| Competitor | Another product they use or look at |
| Timing | When they decide, or why not now |
| Missing feature | Something they need that you don't have |
| Praise | Something they like |

"What your team promised" is a list apart. It holds your side's words, so it never counts as a customer's voice.

## For copywriters

Owners and editors can filter quotes by more than the topic:

| Filter | What it holds |
| --- | --- |
| Theme | How they do it today, cost of the problem, why now, the result they want, words for the solution, tools they use. The AI picks it. A quote can have none |
| Job of the speaker | Leadership, operations, finance, technology, people and hiring, or sales and marketing. Only if they say it on the call ("I'm the office manager") or it stands behind their name in the transcript. Otherwise it stays empty. Nobody guesses it |
| Said by | Already a customer, if your CRM had a won deal with the company on the day of the call. Someone who hadn't bought yet, if a deal was open then |
| Only strong quotes | The AI found that it makes sense by itself and says something concrete. It has five words or more |

Themes are never counted. The numbers on the page count by topic only.

**Names of people** become [name], and the quote says that a name was taken out. We know the names of those on the call, of your team and of the contacts in your CRM. The AI also points at names nobody knows yet, and code checks that they stand in the line. A misspelled name, or one without a capital letter, can stay, so read a quote before you publish it. The company's name still stands with each quote.

Quotes from before this was added have no theme or job. They get them only if their call is read again.

## Calls that are left out

No quotes come from these calls, and they don't count. "Calls left out" lists them for owners and editors, with the reason:

- **Your own team:** no customer is marked on the call.
- **Nobody came:** only one person of your side spoke, and only a few words.
- **Very short:** fewer than 20 words, unless the recorder says it took two minutes or more.
- **Speakers not told apart:** everything stands under one name, so nobody can know who said what.

If one of them was with a customer, open it under Calls and say who the customers are. Then it is read again. Calls that a recorder shows to be among your own team never come in at all.

## How we count

We count companies, not mentions. A customer who says something nine times counts once. A call whose company we don't know counts for nobody, and the page says how many of those there are. The sample company's calls are shown until the first call of your own is here. They are never counted together.

"More than before" appears only when luck alone would hardly make such a difference: less than 1 chance in 20, given how many companies had calls in each period. With few companies, that takes a big difference. If nothing passes, the page says so.

## Using a quote

- **Copy** takes the company, the call, the day and the time in the call along, and what is known about the speaker.
- **Show the lines around it** opens a few lines before and after.
- **Mark safe to use** lets everyone in the workspace see the quote. It isn't the customer's permission: ask them before you publish their words or their name. A marked quote stays when its call is read again or its transcript expires.

Readers see only quotes marked safe, without the themes and the rest that is for copywriters, unless an owner lets readers see calls.

"Written by AI" stands before the one-line summary. A summary with a number or a name that isn't in the quote is dropped.

## Finding things

The search finds words. If your install has a search index in Cloudflare (Vectorize), it also finds other ways to say the same: "too expensive" finds "It costs more than a spreadsheet". The page tells you when only words were searched. [Installing](install.md#search-by-meaning) says how to get the index.

## Questions for the Brain

Each night, code looks at whether three or more companies said something in the last 30 days that doesn't fit an approved fact. Then a question with their quotes waits under Brain. The AI only points at the quotes, and code counts the companies. No fact changes by itself.

## When you see

| You see | What it means |
| --- | --- |
| "The AI is switched off" or "AI limit is used up" | New calls stay in line. All quotes you have still work. [Change the limit](ask.md#the-spending-limit) |
| "Calls couldn't be read" | We try again on the next three nights. You can also press "Try these again now" |
| "Nobody said that" | No quote has these words in this time. Try a longer time |

## For developers

- `src/voices/read.ts` reads calls, `left-out.ts` says which are skipped, `names.ts` takes names out, `roles.ts` finds a speaker's job, `page.ts` builds the page, `vectors.ts` keeps the index for meaning, and `against.ts` compares quotes with facts. `src/metrics/voices.ts` counts.
- Any new place that stores or shows quotes has to leave out the topic "promise", or say whose words it is.
- Deleting quotes or lines? Call `forgetVectors(env, ids)` too. The night also takes out whatever is no longer in the database.
- A new model, size or way to write the text for the index needs a higher `MEANING.version` in `src/ai/models.ts`. The nights then make the index again.
- `npm run evals` also reads 27 sample and made-up calls and runs two comparisons with facts. With the real AI, on December 30, 2026, 27 of 28 were right. It missed "My Sunday nights are mine again" as praise. The themes, the mark for strong and the names the AI points at came later. The real AI hasn't been asked for them yet: one call with names runs with a hand-made answer until someone records new ones with `npm run evals:live`.
