# 5. No preview for each pull request yet

**Decided:** December 2026. **Costly to undo:** no.

[The plan](../plan.md) gives each branch in this repo a test address of its own, with its own databases. **We left that out of Phase 1. It isn't built.**

**Why.** It needs a third Cloudflare key, with the right to make and delete databases, that runs on code nobody has merged. It also needs a clean-up job and a lock on each address, because previews are open to anyone with the link. That is a lot to guard for one maintainer.

**What we do instead.** The browser tests run the whole app on every pull request, forks included. A merge to `dev` goes to staging at once. To try a branch by hand, run it on a laptop with sample data.

**Look again when** a second person starts reviewing changes to the screens.
