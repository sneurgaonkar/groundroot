# 14. A company's own data warehouse

**Reading: decided** December 2026. **Costly to undo:** no.
**Copying out: decided and built** December 31, 2026, by the owner of this project. **Costly to undo:** a little. Whoever built reports on the copy loses them.

**Nobody needs a warehouse to use Groundroot.** Every page works without one. Some companies keep their cleanest list of customers there, though, and would rather have us read that than a CRM.

## Reading, which is built

- **BigQuery only,** behind one small interface: does the key work, which columns does a table have, and give me these columns. Snowflake or Databricks would need those three and a key of their own.
- **A list of tables.** An owner names up to three: companies, contacts and deals, each with the columns to read. Our own code refuses every other table before a request leaves, whatever the key could see. A second check looks at the finished question, and lets out only named columns of one whole table.
- **Code writes the question.** Nobody types SQL, and no text from a person or from the AI ever goes into it. Names are checked letter by letter.
- **A key that can only read.** A service account of its own, with a token for reading that lasts an hour.
- **A limit on the cost.** BigQuery stops a question that would go through more than 10 GB, before it costs anything. A table with more than 200,000 rows is refused, and the page says so.

**What we accept.** A view on the list can show rows of tables that aren't on it. Whoever made the view decided that. And each night the whole table is read again, because a table can't say what was deleted.

## Copying out, which is built too

Once a day, Groundroot copies its own tables into one dataset in the company's BigQuery, so that its analysts can join them with everything else. It is off until an owner turns it on with their password. **It has only been tested against a made-up BigQuery, never against Google's.**

- **A second key.** A service account of its own, with the role BigQuery User. It can make a dataset and fill it, and sees no other. An account that reads for Groundroot is refused here, and the other way round, whichever of its keys someone pastes.
- **One dataset that we made.** Groundroot makes it and puts a mark on it with this install's own ID. It looks at the mark before every run. A dataset without it is refused, and so is one that holds someone else's table under a name we need. Other tables in it are never touched.
- **A list of its own.** `src/copy-out/tables.ts` names every table and column, shorter than what an export holds. A new one stays here until someone adds it there, and a test fails if that happens by accident.
- **Whole tables.** Each table is uploaded in parts, and Google replaces the old one in one go when all of it has arrived. If a run stops halfway, every table is the old one or the new one. Loading is free at Google. Storage and questions aren't.
- **A way out of its own.** The list of allowed requests has a second part that only this code can use. It allows making this dataset, replacing and deleting tables on our list, and looking at how far that is. It has no way to read a row.

**What goes there**

| | What | Not in it |
| --- | --- | --- |
| Always | Companies, deals and their history, leads and signups as rows without a person, stages, campaigns, daily numbers, searches | Who owns a deal, IDs that a tool gave a contact, and changes of owner |
| If an owner ticks it | Contacts, with names and emails | |
| If an owner ticks it | Quotes from calls that someone marked safe to use, with the company | Who said it, what the AI made of it, and calls without consent |

Facts, drafts, transcripts, what was written in the CRM, chats, accounts, the activity log and the sample company never go. The first plan had approved facts in it. We left them out, because they are free text that can name anyone, and analysts don't need them.

**Why only quotes marked safe to use.** A person has read each of them and decided that it may be shown outside the team. Everything else a customer said was meant for the call.

**What could go wrong, and where it is tested**

| What | What we did | Tests |
| --- | --- | --- |
| Someone asks to be forgotten, and stays in the copy | A new copy starts at once, also if one is running. If it fails, it is tried again and an owner gets an alert. The page says what is left: Google keeps old versions for 2 days, the shortest it allows, and its support can bring them back for 7 more. Copies that analysts made are out of reach | `src/copy-out/copy.test.ts`, `src/copy-out/routes.test.ts` |
| More people can read it there than here | The page says so, before and after it is turned on | `test/browser/copy-out.spec.ts` |
| The wrong dataset or table is overwritten | The mark, checked by us before each run and by Google with each table | `src/copy-out/copy.test.ts`, `src/copy-out/allowed.test.ts` |
| Something internal leaves the hub | The list of columns, compared with that of an export and written out a second time in the test | `src/copy-out/copy.test.ts` |
| It stops halfway, or a step runs twice | Google replaces a table whole or not at all | `src/copy-out/copy.test.ts` |
| The key is used for something else | Two lists of requests, two kinds of token, two places for the keys | `src/copy-out/allowed.test.ts` |

**When it ends.** Taking an option away deletes its table. Turning the copy off deletes our tables there, unless the owner keeps them. Then Groundroot forgets the key and can never reach them again, and the pages say so. "Delete everything" deletes them too, and says plainly if it couldn't. The empty dataset stays, because our own list of requests has no way to delete one.

**What we accept.** The name of a deal or a campaign can hold a person's name, and it goes along. Up to 9 days can pass before a forgotten person is gone from Google for good. A company's own admins at Google can change the access and the history of the dataset, and we don't look at that again.

**The rule.** CLAUDE.md now has this one exception, in these words:

> Copying out may write to one dataset that an owner named and that Groundroot made, with a key of its own, and only the columns an export may hold. An owner turns it on with their password. No other code may use that key or that address.

**Later.** Another warehouse would need the seven functions of `CopyLake` in `src/copy-out/bigquery.ts`, and its own part of the list.
