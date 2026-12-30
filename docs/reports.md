# The reports

Website, Pipeline and Funnel. Each fits on one page and has the same parts in the same order: the main point in one sentence, at most five numbers, one chart with its table, what stands out, and the details in tables. Code counts all of it, never AI. Owners, editors and readers see the same.

Every report is about the last four whole weeks, next to the 28 days before. "What stands out" follows [the same rules as everywhere else](numbers.md#above-or-below-the-usual), so a small difference is never called a change. Select a number to see what it means and the rows behind it.

## Website

Needs Google Analytics. Visits, visitors and key actions, then channels, landing pages and devices.

**Visitors can't be added up.** Someone who comes on Monday and on Thursday is one visitor, so seven daily counts say too much. Groundroot asks Google Analytics each day for the visitors of the last 7 and the last 28 days, and never adds those up. In the chart, someone who comes in two weeks counts in both.

**Landing pages** are the pages where visits start. Groundroot keeps the 25 busiest and counts the rest as one. The report shows ten. "–" means that a page wasn't kept on its own in those days, not that nobody came.

After an update from an earlier version, the next sync reads the last 26 weeks again, once, to fill this in.

## Pipeline

Needs your CRM. Open deals by stage, how the open pipeline moved, and what was opened, won and lost by source.

- **Stages.** Two pipelines can have stages with the same name. They are shown apart, with the pipeline in front.
- **Middle time in stage.** Half of the deals have been in that stage for longer, half for less. It counts from the last time a deal came into it.
- **Movement** adds up from start to end, as [the bridge](numbers.md#the-pipeline-bridge) does.

There is no score for the quality of a deal, because no tool gives us one we can explain.

## Funnel

Needs your CRM. It counts companies, not contacts: how many became a lead, were qualified, got a deal and became a customer.

A company counts once for each step, on the first day it got there. Five contacts from one clinic are one lead. A contact without a company can't be counted here, and the page says how many there are. The months follow your fiscal year.

"Where companies stop" follows the companies that became a lead in that time and says how far they are now. New ones have had little time, so the last steps still grow.

## How fresh it is

Each report is saved after a sync and says when it was put together. If something newer has come in, you see the last copy while a new one is made. **Refresh** makes one now, at most every two minutes.

A copy goes at once when a tool's data is removed or a person is forgotten. One made under another definition, currency, time zone or fiscal year is never shown.

You can put your own wording in place of a definition with an approved fact in Brain, such as `definition.visitors` or `definition.funnel_lead`. It changes the words, not how the number is counted.
