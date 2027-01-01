# Write a connector

A connector lets Groundroot read from one more tool. It is a folder with five functions, and it gives back the same plain records as every other connector. The rest of the app never learns which tool they came from.

If the tool can export a file, you may not need one: **Another CRM**, **Ad spend** and **Email results** already take a CSV from any tool. Open an issue before you start, so that two people don't build the same thing. You need the app running on your computer: [CONTRIBUTING.md](../CONTRIBUTING.md) shows how.

## 1. Copy the template

Use small letters and digits for the folder's name:

```sh
cp -r src/connectors/_template src/connectors/examplecrm
```

The copy works as it is, with a tool that doesn't exist. Its test shows what a finished connector does.

## 2. Say what it may ask for

Write the list of allowed requests first. `src/connectors/allowed.ts` holds every address that may be asked, by tool, with its method. Add your tool there, with the whole address in each pattern. **Reading only.** Nothing that creates, changes, deletes or sends.

Every request goes through `send(service, address, options)` in `src/connectors/send.ts`. It checks the list right before the request leaves, stops after 25 seconds, refuses very large answers and never follows a redirect. Then add the writes your tool offers to `src/connectors/allowed.test.ts`, which proves that each one is refused.

## 3. Turn their records into ours

The shapes are in `src/connectors/types.ts`, and the names of daily numbers and channels are in `src/connectors/tools.ts`.

- Describe what the tool sends with a Zod schema, and only the fields you use. Treat all of it as untrusted.
- Use `collect` for the records. One that doesn't fit is left out with its ID and a reason in our own words. It never stops the others, and the reason never holds a value from the record.
- `null` means "the tool doesn't say". Never guess, and never use zero for a missing number.
- Turn amounts into whole cents with `minorUnits` in `money.ts`, and source names into our channels with `channelOf` in `channels.ts`.
- An ad platform can also send `settings` with a page of days: the name, status and budget of each campaign on that day. Send the campaign's own ID, and today's settings only, unless the tool keeps a history.
- `next` is where the following page starts. It has to work days later, in a new connector, because a sync can stop and carry on.

## 4. The five functions

| Function | What it does |
| --- | --- |
| `connect` | Checks the key by using it. Returns nothing, or throws |
| `status` | `connected`, `waiting` if there is no key yet, or `broken` with the code of an error |
| `read` | Runs one of the actions in `ACTIONS`. `reader` refuses everything else |
| `describeAccess` | What is read, what the key allows beyond that, and every company that sees the data |
| `disconnect` | Ends the access at the tool if that's possible. It must be safe to run twice |

A failure is one of two kinds:

- `TryAgain`: the tool is busy, slow or down. The sync waits and tries again.
- `AppError`: trying again won't help. Use a code from `src/connectors/errors.ts`, or add one that says what happened and what to do next, in words a marketer can use.

## 5. Make the app know it

1. In `types.ts`, add your tool to `TOOL_KINDS`.
2. In `tools.ts`, describe it in `TOOLS`: its title, what it brings and how it can be connected. The Connections page shows exactly this. For daily numbers, `daysBehind` says how late the newest day normally is, and Groundroot raises an alert when no new days come in. Leave it out if a day without activity has no row and that is normal, as with paused ads.
3. In `index.ts`, open your connector in `openConnector`.
4. In `access.ts`, add what it reads, or return your own note from `accessFor`.
5. In `src/modules/connections/ways.ts`, write the steps for making the key. Use the names from the tool's own guide, and ask for the smallest right to read.

## 6. Test it with made-up answers

Keep a few recorded answers in your folder, such as `answers.json`. **Replace every name, email, ID and number with made-up ones** and use addresses that end in `.example`. `answerWith` in `src/connectors/test-helpers.ts` gives them back, so no test ever reaches the real tool.

A CRM also joins the shared checks in `src/connectors/test-checks.ts`, which run the same questions against every route. `src/connectors/hubspot/hubspot.test.ts` shows how. Then run:

```sh
npm run typecheck
npm run test:unit -- src/connectors
```

Cover all of these: paging, carrying on from a saved place, a bad record, slow down, time-out, wrong key, missing permission, a refused action, and disconnecting twice.

A tool that brings meetings or calls finds their company with `src/connectors/company-match.ts`. Don't write a second way to match.

## 7. Write down what it touches

- In [privacy.md](privacy.md), add the company and what it sees.
- In [threat-model.md](threat-model.md), add what could go wrong with this source.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "Groundroot refused that, because it isn't on the short list" | The address isn't in `allowed.ts`, or the action isn't given to `reader` |
| "The tool sent an answer that Groundroot can't read" | The outer schema doesn't match. Compare it with the tool's documentation |
| Every record is skipped | Look at `why`. It names the first field that doesn't fit |
| Your tool only offers a sign-in page | Open an issue first. We use no connection platform ([decision 9](decisions/0009-our-own-connections.md)), and a sign-in page needs an app that each company registers itself. Look for a key, a service account or a file |
| Your tool has to write something | Stop and open an issue. Connectors only read, with two exceptions, both in Slack: [notes](decisions/0007-posting-to-slack.md) and [one notice](decisions/0013-reading-slack-channels.md). The [daily copy to BigQuery](decisions/0014-a-data-warehouse.md#copying-out-which-is-built-too) isn't a connector, and has its own key and list |
