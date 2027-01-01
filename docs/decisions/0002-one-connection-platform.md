# 2. One connection platform, behind our own switch

**Replaced** in December 2026 by [decision 9](0009-our-own-connections.md), before the first release. Kept as a record.

**Decided:** December 2026. **Costly to undo:** no, by design.

Corsair, in its hosted form, handles "sign in with..." for other tools. It is the only platform of its kind we use. Two other ways in stay open for every source: a pasted key, and a CSV file.

**Why.** Google and others ask for a review of every app that connects. A marketer can't do that alone, and one maintainer can't do it for every tool. One platform means one bill, one contract and one company to name on the privacy page.

**How we stay free to leave.** Only `src/connectors` may know its name, and CI checks that. Every source goes through our own list of allowed read actions. Transcripts never pass through the platform.

**One exception.** The `sources` table stores which way in a source uses, and one of the values is the platform's name. It can stay as an old label if we ever change platform.
