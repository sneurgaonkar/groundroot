# 1. Wrangler, not Cloudflare's newer cf tool

**Decided:** December 2026. **Costly to undo:** somewhat.

Cloudflare now recommends its newer tool, `cf`, for new projects. We use Wrangler and a `wrangler.jsonc` file.

**Why.** The Deploy button is how a marketer installs this. For repos that use Wrangler, the button's form asks for secrets, such as the setup code, and shows our explanations. For repos that use `cf`, Cloudflare's docs say it skips those questions. The installer would then have to find the right settings page on their own, before the app works.

**What it costs.** We'll have to move one day, if Cloudflare stops supporting Wrangler.

**Look again when** the button asks the same questions for `cf` repos.
