# Write

Get a first draft from what your company has approved. You edit it, copy it, and use it where you need it. Write never publishes or sends anything.

## Make a draft

1. Open **Write** and pick a recipe, such as "Battlecard" or "Cold email". A recipe says what to read, what to write and what to check.
2. Answer up to three short questions. A few words are enough, and you can leave out what you don't know.
3. Press **Write a draft**. It can take a minute or two.

You can also start from an answer under [Ask](ask.md): type "write an email about that", press one of the links after "Draft from this", or open a saved answer and press "Turn into a draft". From an answer in a chat, only its approved facts and the quotes marked safe to use come along. Facts that are for your team only stay behind.

## What goes in

- Facts that someone approved in the [Brain](brain.md). Drafts of facts stay out, and so do internal facts, features that aren't live yet and anything marked undecided. If a fact has a line to say, only that line is used.
- Customer quotes that someone marked safe to use, word for word. Once a tool or file of your own is connected, the sample company's customers and campaigns stay out. Its facts stay until you remove the sample.
- Numbers from the Numbers page, and one campaign, if the recipe asks for them.
- What you typed.

What is missing becomes a blank in square brackets, such as [Your name].

## Claims that need a source

Each sentence with a number, a customer, a result or a comparison is compared with your approved facts and cleared quotes. If none of them says it, the sentence is underlined, and the list beside the text says why. You can:

- **Show** it in the text and change it,
- **Delete** the sentence, or
- **Add as a fact**, if you can prove it. It goes to the Brain as a draft. The sentence stays marked until someone approves it there.

The check runs again as you edit, and uses no AI. It warns you, and you decide. It compares words, not meaning, so it can miss a claim in unusual words, and mark one that is fine. Read each draft before you use it.

## Save, copy and share

"Copy" keeps headings, lists and bold words. "Copy as plain text" leaves them out. Each draft keeps its last ten versions.

Owners and editors see all drafts. Readers see a draft only after someone presses "Mark it ready for readers". When you change it later, it's hidden from them again.

Sending a business email in the US? It needs an honest subject line, your postal address and a way to opt out that works. The [CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) has the details.

## Internal links

A page under Write. It finds places on your own website where a link to another of your pages would help.

1. Groundroot has to know your website: see [Your website's address](brain.md#your-websites-address). It reads the list of pages at night.
2. An owner or editor presses **Look for links**. It reads your pages one after another. You can leave: what is left is looked at in the mornings.
3. Say **Approve** or **No** to each place. A no is never suggested again.
4. Add the approved links on your website yourself, or press **Download as CSV** for whoever does it. Groundroot can't change your website.

The words are always there already. Code compares the page's sentences with the titles of your other pages, the AI picks a few words from a sentence or none, and code checks that they stand there word for word, once, outside headings and other links. It never writes or changes a word.

| Limit | Number |
| --- | --- |
| Links on one page | 3, open and approved together |
| Links to one page | 5 |
| Pages in one round | 200. The rest come first in the next one |

After your first look, a new round starts by itself every four weeks. Then you also see which approved links are on your website, and where the page changed so that the words are gone. Pages about privacy, terms or signing in, tag pages and the home page are never suggested. A page needs a title that Groundroot has read, and up to 100 are read a night.

It works on what your server sends. If a page builds its text only in the visitor's browser, there is little to read, and the page counts as one that couldn't be read.

## Without AI

If the AI is switched off, or this month's limit is used up, each recipe opens as an outline. Its facts and quotes are listed beside it, ready to put in, and the check for claims works as always. The look for internal links waits until the AI is back.

## Change a recipe

Owners can open a recipe and press "Change this recipe", and "Go back to the original" brings ours back. "Add your own recipe" starts from a blank one. A recipe can only read, think and draft. It can't send, spend or change anything, and it can't switch off the check.

To add a recipe that ships with Groundroot, see [Write a recipe](write-a-recipe.md).

## The library

**Library**, under Write, holds AI skills, prompts and recipes that people on your team want to share. The recipes that ship with Groundroot are there too, as text.

1. An owner or editor presses **Add a file**, says what it is for, which AI tools it works with and what it needs, and pastes the text or picks a text file.
2. Groundroot looks for keys, passwords, emails, phone numbers, card and account numbers, signs that nobody can see, and names of people in your CRM. If it finds one, nothing is saved. It tells you the line and the kind, and never shows the value.
3. An owner reads the file and approves or refuses it. Until then, only owners and its author see it.
4. Everyone can copy an approved file in one click.

A changed file needs a new yes. An owner can take one out of use, and the author or an owner can delete it. The library holds 300 files of up to 40,000 characters.

A file is only ever text. Groundroot doesn't run it, doesn't give it to its own AI, and doesn't let Ask or an assistant search it. The look for keys knows common forms and can miss an unusual one, so read a file before you approve it. If a contact in your CRM has a name that is also a common phrase, a file with that phrase is refused too: write it in small letters. If a key that it found was real, change it where it came from.

## Checking the AI

`npm run evals` checks a draft from each recipe, made with the sample company. It also puts ten claims that nobody approved into each draft. The answers come from a recording, `evals/recorded-write.json`.

The recording of December 30, 2026, with the real AI and made-up data:

| What | Result |
| --- | --- |
| Drafts with the right parts and length, only cleared quotes, and no customer who didn't agree | 16 of 16 |
| Planted claims that were found | 160 of 160 |
| Sentences marked although a fact says it | 1 of 343 |

Recipes and the check were improved after earlier runs of the same 16 requests, so new ones will do a little worse. A draft took about 40 seconds. When the first AI model thinks for too long, the second one takes over, and its drafts are plainer.
