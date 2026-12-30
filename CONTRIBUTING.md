# Contributing to Groundroot

Thank you for helping. You don't need to write code to be useful here.

**Where things stand:** the groundwork is being built. For now, the most useful help is ideas, stories about setting up tools like this, and doc fixes. Some rows below say when they open up.

## Ways to help

| Kind of help | What you touch | Guide |
| --- | --- | --- |
| Ideas and setup stories | An issue | None needed |
| Docs and wording | Any page | None needed |
| Recipe, no code (opens later, with the AI parts) | One text file | A guide that comes with it |
| CSV column match for a new tool | The `also` lists in `src/connectors/tools.ts`, and one made-up example | `docs/connect-files.md` shows what a file needs |
| Connector | One folder copied from `src/connectors/_template/` | `docs/write-a-connector.md` |
| Module | One folder copied from `src/modules/_template/` | `docs/write-a-module.md` |

Core parts such as sign-in, encryption, the database shape and the verifier need an agreed issue first.

When starter issues open, they are labeled `good first issue`. Comment on one to ask for it. It's yours for two weeks, then it's free again.

## Local setup

It takes about 15 minutes. You don't need a Cloudflare account, a connection account or an AI key.

1. Fork the repo and clone it. Switch to `dev`.
2. Install the [Node](https://nodejs.org) version named in `.nvmrc`, then run `npm ci`.
3. Run `npm run setup`. It makes a local database, writes throwaway secrets and loads the sample company.
4. Run `npm run dev` and open the address it prints. Sign in with the test accounts shown in the terminal, one per role. The owner sets up two-step sign-in the first time, like every owner. There is no way to skip it, not even here.
5. Run `npm test` before you push. The first time, get its browser with `npx playwright install chromium`.

| Command | What it does |
| --- | --- |
| `npm test` | Everything below, in order |
| `npm run typecheck` | Checks the types |
| `npm run test:repo` | Checks the project rules and tests the scripts |
| `npm run check:licenses` | Checks every package's license. After a package change, run `npm run notices` and commit the result |
| `npm run test:unit` | Runs the unit, migration and leak tests in Cloudflare's local runtime. Add `-- path/to/file` for one file |
| `npm run test:browser` | Clicks through the app in a real browser |
| `npm run load` | Measures the app at full size. Slow, and not part of `npm test`. See [docs/load-test.md](docs/load-test.md) |
| `npm run db:generate` | Writes a migration after a change to `src/db/schema.ts` |

## How review works

1. If you're an outside contributor, your checks start after the maintainer approves the run.
2. The maintainer reads the pull request and replies, usually with questions or small requests.
3. Once the checks pass and the review is settled, the maintainer merges it into `dev`.
4. It ships with the next release, when the maintainer moves `dev` to `main`.

Reply times are in [SUPPORT.md](SUPPORT.md). A pull request waiting on its author is closed kindly after 30 days, and is welcome back any time.

The rules below apply to people and coding agents alike.

# Raising a pull request

Branches
- `dev` is staging. `main` is production.
- Fork the repo, or branch from `dev` if you have access. Name the branch
  feature/..., fix/..., docs/... or chore/...
- Open the pull request against `dev`. Pull requests to `main` are closed,
  except the maintainer's own from `dev` or an urgent hotfix/... branch.
- Bring in the newest `dev` before you ask for a review.

Size
- One change per pull request. A fix and a clean-up are two.
- Aim for under 400 changed lines, not counting lock files, recorded
  answers and generated files.
- Open an issue and wait for a yes before anything large: a new module or
  connector, a new package, a database change, or anything in sign-in,
  security, encryption or the verifier. Small fixes need no issue.

Title and commits
- Title: type(area): what changes, in the present tense, under 72
  characters. Example: feat(numbers): show pushed deals by month
- Types: feat, fix, docs, test, refactor, perf, chore.
- Add ! after the area if people must do something when they upgrade, and
  say what in the description.
- Pull requests into `dev` are squashed, so the title becomes the commit message.
  Commits inside your branch can say what you like.

Description
- Fill in every part of the template: what a user sees before and after,
  why, how you tested it, and what could go wrong. Write "none" if a part
  doesn't apply. Link the issue with "Closes #123".

Tests and pictures
- Every change in behavior has a test that fails without it.
- Run `npm test` and say what you ran.
- For a change on screen, add before and after pictures in light and dark
  mode and at phone width, taken with the sample company only.
- Cover the loading, empty, error and late states of a new page.

Data and secrets
- Never include real customer data, names, emails, transcripts, keys or
  private links, in code, tests, pictures, logs or the description.
- Recorded answers from a tool must be made up or fully replaced.
- If a secret slips in, cancel that key at once and tell the maintainer
  through a private security report. Deleting the commit is not enough.

New packages
- Say why it's needed, its license, its size and what you tried without it.
- Code that ships: MIT, ISC, BSD or Apache-2.0 only.
- Never paste AGPL or GPL code. Name the source and license of anything
  you copied.

Database changes
- One numbered migration. Never edit one that has been released.
- Add first. Remove a column only two releases after its last use.
- The previous version must still run on the new database. Say how you
  tested the upgrade on a filled sample database.

Written with AI
- Allowed. You are the author. Read every line, understand it, run it and
  be able to explain it in review.
- Say in the description which parts an AI tool wrote.
- An agent may open a pull request only when a person asked it to and
  will answer the review. No unattended bulk pull requests.
- Agents follow CLAUDE.md, never change LICENSE, workflow files or
  security settings unless the issue asks for it, and never merge someone
  else's pull request.

Checks, review and merge
- Every required check must pass. Don't skip, weaken or delete a test to
  get there. If a check looks wrong, say so.
- A first-time contributor's checks start after the maintainer approves
  the run. That can take a few days.
- The maintainer reviews every outside pull request and merges it into
  `dev`. Expect a first reply within a week.
- Answer review comments with a new commit, not a force push, so changes
  are easy to follow.
- Only the maintainer moves `dev` to `main`. Your change ships with the
  next release, and the release notes thank you by GitHub name.

License
- By opening a pull request you agree that your work is under this repo's
  MIT license, and that you have the right to give it.
