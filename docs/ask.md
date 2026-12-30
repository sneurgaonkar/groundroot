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
| What your company has approved | "How much is the Standard plan?" |
| One company or campaign | "What's going on with (company name)?" |

Press a number in an answer to open the rows behind it. "Save" keeps an answer for you alone. "Copy" takes its sources along.

## What it won't do

It doesn't predict, and it doesn't say why something happened. It can show what was logged around the same time. It doesn't give out personal details, and it can't change or send anything. If the answer isn't in your workspace, it says so and names the tool that would have it.

## When you see

| You see | What it means |
| --- | --- |
| "Typed questions are off" | The AI is switched off. The ready-made questions still work |
| "This month's AI limit is used up" | Wait for next month, or raise the limit as shown below |
| A list in place of sentences | The AI's words didn't pass our checks, or took too long. The numbers are the same |
| "Not final" or "Late" | Some days are still coming in, so the number can change |

## The spending limit

AI use stops at $20 a month. Cloudflare also gives a [free amount each day](https://developers.cloudflare.com/workers-ai/platform/pricing/), which we don't subtract. The count is our own estimate, and you can see it on the Health page.

To change the limit, open your Worker in Cloudflare, go to **Settings, Variables and Secrets**, and add a secret named `AI_MONTHLY_LIMIT_USD` with a number, such as `50`. Use `0` to switch the AI off. As a secret, it survives updates.

## For developers

1. `src/ask/answer.ts` sends the question to the AI, which fills in a form (`lookupForm`) with up to four lookups from a fixed list.
2. `src/ask/lookups.ts` checks the form and runs it. Numbers come from `src/metrics`. Differences are worked out in `src/ask/compare.ts`.
3. The results become a packet with IDs. The AI writes sentences with those IDs in place of values.
4. `src/ai/verify.ts` checks each sentence. A problem goes back to the AI once. After that, code lists the rows itself.
5. Code puts the values and quotes in.

### Checking the AI

`npm run evals` asks 40 questions, ten tricks and five reworded tricks against the sample company, and lets the Brain suggest facts from a made-up website. Expected values are worked out from the sample's rows, by code that isn't the app's. The answers come from a file, so it needs no account and costs nothing.

**The AI hasn't been measured yet.** Until `evals/recorded.json` exists, the answers in `evals/hand-made.ts` are used, which a person wrote. They test our code and say nothing about the AI. The report always says which kind was used.

To measure the real AI:

1. Run `npm run evals:live`. It writes one file per request to `evals/live/requests`, and ends with code 2.
2. Send `request` from each file to the model named in `model`. Save what comes back as `evals/live/answers/<id>.json`, in this shape: `{"result": <the model's whole answer>, "ms": 3700}`. If the call failed, save `{"error": "<a code>", "ms": 3700}`.
3. Run it again. Answers lead to new requests: first the form, then the text, then second tries. Go on until none is waiting.

When nothing is waiting, it saves `evals/recorded.json`, and `npm run evals` uses that from then on. To keep one run waiting for answer files, set `EVALS_WAIT` to a number of seconds. Record again after changing an instruction: the report says when saved answers are out of date.
