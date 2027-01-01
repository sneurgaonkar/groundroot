# 4. Sample rows are known by their ID

**Decided:** December 2026. **Costly to undo:** yes, once installs hold both kinds of rows.

Every row of the made-up company has an ID that starts with `smp_`. There is no "is sample" column and no second database.

**Why.** The sample company runs through the same code as real data, so it shows that the real thing works. Removing it is one simple rule per table. A forgotten column can't mix it into real numbers, because an ID is always there.

**The rule that keeps it safe.** The app's own IDs never start with `smp_`. An ID from another tool goes in `external_id`, never in `id`.
