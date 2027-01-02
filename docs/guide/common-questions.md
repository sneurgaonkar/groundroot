# Common questions

## Is it ready for real customer data?

Not yet. This is an alpha. Use the made-up company, a test account, or public information such as your own website. An outside security test comes before we call it ready.

## What does it cost?

Groundroot is free. You pay Cloudflare for running it: the Workers Paid plan, $5 a month when this was written, plus AI use. Groundroot stops asking the AI at $20 a month. Whoever installed it can change that limit in Cloudflare. Looking at other websites during the setup of the Brain costs about 6 cents each time.

## Can the AI approve something, or send it?

No. It can suggest facts and write drafts. A person approves, copies and sends.

## Why does an answer say that it doesn't know?

Because nothing approved or counted answers the question. Add the fact to the Brain, or connect the tool that has the data. A wrong answer would cost you more than none.

## Two numbers don't match my other tool. Which one is right?

Open the number and look at the rows behind it. Most often the other tool counts something else, such as contacts instead of companies, or uses another time zone. [See your numbers](numbers.md) explains what each one counts.

## My website couldn't be read. What now?

Some websites ask programs to stay away, and some show their text only after a browser has run their code. The page says which pages it couldn't open. Save those pages or your sales deck as a PDF, and add them as files. [Build your knowledge base](brain.md)

## The page says that web search needs AI Gateway credits. What is that?

To look at other websites, Groundroot uses a search that Cloudflare sells. Someone with access to your Cloudflare account loads credits once, under **AI Gateway**. Everything else works without it.

## Can I use it with Claude or ChatGPT?

It is built for both. An owner allows it, and each person connects their own assistant by signing in and pressing **Allow**. It can then read what you may read, and can't change anything. We haven't tried it with a real account of either yet. Claude Code, Cursor and Codex take a key instead. [Ask a question](ask.md)

## Can I get my data out?

Yes, all of it, at any time. An owner makes an export under **Settings**. The Brain also has its own export, as plain text files. [Your data and the AI](privacy.md)

## Something is broken. Where do I look?

An owner opens **Settings**, then **Health**. It says what failed and what to do. [What to do when it's broken](../runbook.md) has the rest. If that doesn't help, [open an issue](https://github.com/sneurgaonkar/groundroot/issues), without any customer's name in it.
