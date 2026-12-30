# 14. A company's own data warehouse

**Reading: decided** December 2026. **Costly to undo:** no.
**Copying out: open.** Nothing of it is built. The owner of this project decides, because it needs a new rule.

**Nobody needs a warehouse to use Groundroot.** Every page works without one. Some companies keep their cleanest list of customers there, though, and would rather have us read that than a CRM.

## Reading, which is built

- **BigQuery only,** behind one small interface: does the key work, which columns does a table have, and give me these columns. Snowflake or Databricks would need those three and a key of their own.
- **A list of tables.** An owner names up to three: companies, contacts and deals, each with the columns to read. Our own code refuses every other table before a request leaves, whatever the key could see. A second check looks at the finished question, and lets out only named columns of one whole table.
- **Code writes the question.** Nobody types SQL, and no text from a person or from the AI ever goes into it. Names are checked letter by letter.
- **A key that can only read.** A service account of its own, with a token for reading that lasts an hour.
- **A limit on the cost.** BigQuery stops a question that would go through more than 10 GB, before it costs anything. A table with more than 200,000 rows is refused, and the page says so.

**What we accept.** A view on the list can show rows of tables that aren't on it. Whoever made the view decided that. And each night the whole table is read again, because a table can't say what was deleted.

## Copying out, which is not

**What it would do.** Once a day, copy Groundroot's own tables into one dataset in the company's warehouse, so that its analysts can join calls, facts and signups with everything else. It would be off until an owner turns it on.

- A second key, separate from the one that reads. It may write to one dataset and has no right to anything else.
- Column by column what an export may hold (`src/your-data/columns.ts`), and none of what it refuses: no keys, no fingerprints, no passwords, no private chats.
- Contacts' emails and what customers said on calls stay out, unless the owner picks them on their own.
- One table there for each table here, replaced whole each day, so that a copy can be repeated safely.

**What could go wrong.**

| What | How bad | What would help |
| --- | --- | --- |
| Someone asks to be forgotten, and stays in the copy | Bad. We promise that forgetting reaches everywhere | Replace whole tables each day, say "gone there by tomorrow", and check. BigQuery's own history still holds old versions for up to seven days, and copies that analysts made are out of reach. The page would have to say both |
| More people can read it there than here | Bad. Roles here mean nothing there | Say who can see the dataset's name and that its access is set at Google. Leave out what is only for owners and editors |
| The wrong dataset is overwritten | Bad, and can't be undone from here | Write only to a dataset that we made and marked ourselves, and never to one with a table we don't know |
| Facts marked internal leave the hub | Medium | Leave them out, as everywhere else |
| It stops halfway | Small | Fill a second table first, then swap |
| It costs money there | Small | Say it before it is turned on, and copy only what changed in size |

**What the rule would have to say.** CLAUDE.md now says: "Connectors only read. Writes exist only in the clean-up module, behind an approval." A daily copy has no person who approves each one, so it doesn't fit, and we didn't build around it. If it is wanted, the rule needs a second exception with narrow words, such as:

> Copying out may write to one dataset that an owner named and that Groundroot made, with a key of its own, and only the columns an export may hold. An owner turns it on with their password. No other code may use that key or that address.

**What we suggest.** Wait. An owner can already take everything out as one file, and nobody has asked for the daily copy yet. If someone does, start with numbers and records, without people and without calls.
