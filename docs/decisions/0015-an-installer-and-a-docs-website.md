# 15. An installer, and the docs as a website

**Decided:** January 2027. **Costly to undo:** a little. People will have the install line in their notes.

**One line in a terminal comes before the Deploy button.** The button needs a copy on GitHub, a form and a build, and we haven't yet seen a full install pass on a clean account. The installer can ask, check and explain at each step. It uses the same `deploy()` as staging and production, so there is no second way to put the app online. The button stays the goal for people who don't want a terminal.

**It makes the keys.** People pick weak passwords, and a form can't check them. The keys are written to a file that only the person can read before Cloudflare gets them, so a try that breaks off can't lose them. The long one is never printed.

**It never takes an address by accident.** Cloudflare's tool replaces what is at an address without asking when a script runs it. So we look first, and a person has to type "replace".

**The docs are a second Worker, of files only.** The rule is one Worker for the app, and that stays. The docs website has no code, no database and no secret, and nothing connects the two. It is separate because the app is private and the docs are public, and because someone may want either without the other. The pages are made from the same files that Help shows in the app.

**What it costs.** People need Node. On Windows they need WSL for the one line, or Git for the longer way.

**Look again when** the Deploy button has passed on a clean account.
