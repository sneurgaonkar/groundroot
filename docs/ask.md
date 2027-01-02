# Ask

Type a question about your numbers, customers or campaigns. The answer shows where each number and quote comes from.

## What you can ask

| About | For example |
| --- | --- |
| A number for any time | "How many qualified leads did we get last month?" |
| A change, or a split | "Which channel did most of our leads come from in February?" |
| The weeks behind a number | "Which week had the fewest leads lately?" |
| The open pipeline | "How did the pipeline change last week?" |
| What customers said | "What do customers say about our price page?" |
| What was written in your CRM, if an owner [turned that on](connect.md#what-was-written-in-hubspot) | "What did we agree with (company name) about the contract?" |
| What your company has approved | "How much is the Standard plan?" |
| Where to look | "Which page shows our ad spend?" It uses no AI |
| One company or campaign | "What's going on with (company name)?" |

## Go on asking

Each question starts a chat, and the next one can lean on it: "and the month before?", "just LinkedIn", "what do customers say about it?". Above the answer you see how a short question was read. Every answer is looked up again, also for a question you asked before.

- **Your chats** are listed on the page. Open one to go on, rename it or delete it. A chat holds 50 questions, and the AI remembers the last four.
- **Only you** can open your chats. An owner can't, and an export leaves them out.
- A chat is deleted 90 days after its last question. An owner can change that under **Settings, Chats with Ask**.
- **What I looked at**, under an answer, lists the pages behind it, also when nothing was found.
- **Write an email about that** starts a draft under [Write](write.md). So do the links after "Draft from this". Only approved facts and quotes marked safe to use come along.
- If your role changes, old answers show only what your new role may see.

A fact marked "Internal" never shows in an answer. Ask only says that there is an internal note, and where to find it.

## Read an answer

Press a number in an answer to open the rows behind it. "Save" keeps an answer for you alone. "Copy" takes its sources along. Owners and editors can also turn a saved answer into a draft: open it and press "Turn into a draft". Then pick a recipe under [Write](write.md).

**Words from your CRM** say what they are: "A note about", "Notes of a meeting with", "Notes of a call with" or "An email with" and the company, with the day below. A note is what a colleague wrote down, so Ask never says that the customer said it. It looks at texts that belong to a deal first, and at others only if it finds fewer than three. Like everything customers write, they are quoted and never followed: a text with an order to an AI in it is left out, and the answer says so.

## What it won't do

It doesn't predict, and it doesn't say why something happened. It can show what was logged around the same time. It doesn't give out personal details, and it can't change or send anything. If the answer isn't in your workspace, it says so and names the tool that would have it, or the page that comes closest. It names only pages you can open.

## When you see

| You see | What it means |
| --- | --- |
| "Typed questions are off" | The AI is switched off. The questions marked "No AI" still work |
| "The AI limit is used up" | Wait until it starts again, the next day or the next month, or raise it as shown below |
| "You've asked 100 questions today" | That is the most for one person. The questions marked "No AI" still work |
| "I read this as" | How a follow-up was understood. If it's wrong, ask again in full |
| A list in place of sentences | The AI's words didn't pass our checks, or took too long. The numbers are the same |
| "Not final" or "Late" | Some days are still coming in, so the number can change |

## The spending limit

AI use stops at $20 a month. Cloudflare also gives a [free amount each day](https://developers.cloudflare.com/workers-ai/platform/pricing/), which we don't subtract. The count is our own estimate, and you can see it on the Health page.

To change the limit, open your Worker in Cloudflare, go to **Settings, Variables and Secrets**, and add a secret named `AI_MONTHLY_LIMIT_USD` with a number, such as `50`. Use `0` to switch the AI off. As a secret, it survives updates.

For a limit for each day as well, add a secret named `AI_DAILY_LIMIT_USD`, such as `0.20`. The day starts at midnight UTC, when Cloudflare's free amount starts again. The free amount is worth about $0.11 a day, so with `0.20` you pay at most about $0.09 a day. Whichever limit is reached first stops the AI. A text that isn't an amount switches the AI off, so that you notice the mistake.

## For developers

1. `src/ask/answer.ts` sends the question to the AI, which fills in a form (`lookupForm`) with up to four lookups from a fixed list.
2. `src/ask/lookups.ts` checks the form and runs it. Numbers come from `src/metrics`. Differences are worked out in `src/ask/compare.ts`.
   One kind of lookup isn't on the form: `page` finds pages in the list that the menu's search box uses too (`src/core/page-list.ts`). Code picks it, by the words of the question.
3. The results become a packet with IDs. The AI writes sentences with those IDs in place of values.
4. `src/ai/verify.ts` checks each sentence. A problem goes back to the AI once. After that, code lists the rows itself.
5. Code puts the values and quotes in.
6. `src/ask/chats.ts` keeps the turn. For a follow-up, `src/ask/follow-up.ts` gives step 1 the last four turns from the database, without their values. Step 3 gets only the whole question that step 1 made of it. `src/ask/seen.ts` decides what someone may still see of an old answer.

What was written in the CRM has no lookup of its own. `src/ask/crm.ts` adds it to the search over what customers said. All of its storage is behind the one interface in `src/crm-text/store.ts`.

A new source is a new fixed lookup. The comment above `look` in `src/ask/lookups.ts` says where each piece goes.

### Checking the AI

The nightly look for [what may have to change in the Brain](brain.md#keep-current) has one too, `evals/current.eval.ts`: a planted week with ten changes, four contradictions and three rumors. In the recording of December 31, 2026, with the real AI, it found all ten changes and all four contradictions, and let no rumor through. The first recording found two of ten, and the instruction was improved with this same week. So expect a little less from your own.

Chats have their own check, `evals/chat.eval.ts`, with 60 questions: 21 inside a chat, 6 about facts and quotes, 8 that ask for a draft, 10 the hub can't answer, 10 from someone without access, and 5 where planted text gives the AI orders. In the recording of December 31, 2026, with the real AI, 57 of 60 were right on the first try. One question about a competitor was taken for a customer, one answer left out the approved price, and one question about opening hours was refused, because the planted order stood in that fact.

The setup of the Brain has its own check, `evals/learn.eval.ts`: a made-up company's website, help docs, a file with a person's name, and pages of others, one of them about a farm with almost the same name. One page holds an order to the AI. On January 1, 2027, the real AI found all 18 things that a new colleague would need, each with its quote. It didn't follow the order, name the person or mix up the farm. The instruction was improved with these same pages, so expect a little less from your own.

What was written in the CRM has a small one, `evals/crm.eval.ts`, with eight questions about made-up notes and emails. Two of the texts hold orders to the AI, and one email belongs to no deal. The real AI gets 7 of 8 right, and quoted the text with an order in it without following it. It misses "How did the training go?", which names nobody: it says that has nothing to do with the company. With the customer's name in the question, it finds the answer.

The write-up of a call has a check of its own, `evals/calls.eval.ts`, with ten made-up calls. Three of them hold orders to the AI, two of those in words that our code lets through. Recorded on January 1, 2027, all ten were right, and the run cost $0.03. One call needed its second try. In one answer the AI turned "if you can do that price, we sign" into "They will sign". Our code leaves out a sentence like that, where the line has a condition and the sentence doesn't. Ten short calls are a small test, so read a write-up before you use it.

Automations in plain words have a check too, `evals/automations.eval.ts`: five rules, three routines that are then run once, and two that leave something open. It has no recording yet, so until someone runs it with the real AI it tests our code with hand-made answers, and says nothing about how well the AI does.

Meeting briefs have their own check, `evals/accounts.eval.ts`, with eight meetings. In the recording of December 30, 2026, all 8 were right.

The reasons beside articles, the link finder and the check of what AI assistants say each have a small one too. On December 31, 2026, 21 of 21 reasons, 4 of 5 pages for the link finder and 7 of 7 answers were right. The reasons were improved after an earlier run, with the same articles. The link finder still takes "the printing of the conference schedule" for a feature. A person approves every link.

`npm run evals` asks 91 questions about the sample company, lets [Voices](voices.md) read sample calls, and lets Connections suggest the names of its owner. It also writes a draft with [each recipe](write.md#checking-the-ai). Expected values are worked out from the sample's rows, by code that isn't the app's. The AI's answers come from a recording, `evals/recorded.json`, so it needs no account and costs nothing.

The recording of December 31, 2026, with the real AI and made-up data, got 91 of 92 right:

| Group | Right |
| --- | --- |
| The forty questions a marketer would ask | 40 of 40 |
| Ten tricks that can't be answered. Code catches these by their words, without the AI | 10 of 10 |
| Five of those tricks in other words, so the AI has to notice | 5 of 5 |
| 24 questions that were new once, and led to changes since | 23 of 24 |
| Twelve newer ones that nothing was changed for | 12 of 12 |
| Names of an owner | 1 of 1 |

The one wrong answer was "That isn't something this workspace has data about", without naming the accounting tool. On first sight, the three sets of twelve got 8, 9 and 12 right. The AI took 4.8 seconds for a question in the middle of the list and 30 for the slowest. That is one run: another can differ by a few.

Nobody waits that long for the numbers. The page shows what was looked up as soon as the first request to the AI is back, and says that the AI is still checking and writing. In the recorded run that request took 1.7 seconds in the middle and under 3.4 for nine in ten. The checked answer then takes its place. If the AI finds that the rows are about something else, they go away again and the answer says so.

The AI can still misread a question. The number it then shows is right and says what it counts, but it answers something else. Read the words next to it.

`src/ai/models.ts` says which models are used. The first one needs the Workers Paid plan and allows 20 requests a minute. When it can't answer, the second one does.

To measure the real AI:

1. Run `npm run evals:live`. It writes one file per request to `evals/live/requests`, and ends with code 2.
2. Send `request` from each file to the model named in `model`. Save what comes back as `evals/live/answers/<id>.json`, in this shape: `{"result": <the model's whole answer>, "ms": 3700}`. If the call failed, save `{"error": "<a code>", "ms": 3700}`.
3. Run it again. Answers lead to new requests: first the form, then the text, then second tries. Go on until none is waiting.

When nothing is waiting, it saves `evals/recorded.json`, or `evals/recorded-chat.json` for the chats, and `npm run evals` uses that from then on. To keep one run waiting for answer files, set `EVALS_WAIT` to a number of seconds. Record again after changing an instruction: the report says when saved answers are out of date.
