# The weekly review

One page that says what moved last week, where the change sits, what goes with it and what to decide. You can read it in a minute.

It is made every Monday at 6 AM in your time zone. An owner or editor can also make one by hand, for last week or for any of the 26 finished weeks before. With the sample company loaded, try the last seven weeks: each has its own story.

## What is in it

- **What moved.** Up to five numbers that were clearly away from usual, by the same rules as [everywhere else](numbers.md#above-or-below-the-usual), but compared week by week. With fewer than eight weeks of history it says "too early to tell".
- **Where it sits.** Each number is split by channel, campaign, segment or deal. The parts always add up to the whole.
- **What goes with it**, with how sure that is:

| It says | It means |
| --- | --- |
| Shown in the numbers | Arithmetic proves where the change sits |
| Customers said it | At least two of the companies behind the number said so on a call, and at least a third of all of them |
| Happened at the same time | A change was logged in that week or up to three days before, and the channel it belongs to moved too. It may be a coincidence. If nobody logged anything that fits, an ad campaign that was paused, started or given another budget counts too, as far as Google Ads or your [ad spend file](connect-files.md) says so |

If nothing fits, it says "We don't know why yet" and suggests one check. It never says that one thing caused another.

- **Heard on calls.** A topic that at least four companies brought up, twice as many as usual. If one company brings up a name again and again, the review says that this isn't a trend.
- **Targets.** Each approved [target](brain.md#targets) with what was there at the end of that week, the goal, and how much of its time had passed. They are saved with the review, so a target that you change later changes only new reviews. Make a draft again to take the new one.
- **Problems with the data come first.** After a big import, a failed sync or a changed definition, that number isn't judged. Numbers from a tool that is late are marked "not final".

## Who writes it

Code finds every number, reason and quote. The AI only words the sentences, and gets no customer's name, quote or deal. A checker refuses numbers it typed itself, and claims about causes. If its text fails twice, or the AI is off or at its limit, you get plainer sentences. Nothing is missing then, and the page says so.

## Check it and approve it

Only owners and editors see a draft, and Home reminds them. In a draft you can:

- **Edit the wording.** Numbers stand in curly brackets, such as `{21}`. You can move one or leave it out, but not change it.
- **Mark a reason** as right or wrong. Only your team sees a reason marked wrong. A review whose text still leans on one can't be approved.
- **Take out** a finding.
- **Make it again.** That replaces the draft and your edits.

**Approve** shows it to everyone in the workspace, and fixes the text. If something was wrong, choose **Correct it**. That starts a new version, and the old one stays visible until the new one is approved. Private links then show the new version.

Readers see a customer's quote only if it is marked safe to use, or if an owner opened calls to them.

## Send it on

**Private links** are for someone without an account. There are none until an owner or editor makes one for an approved review. A link works for 14 days, opens that one review and nothing else, and can be ended at any time. Only quotes marked safe to use are in it. Your targets are in it too.

Customer names are hidden: companies, people, their emails and web addresses, also inside sentences, quotes, deals and campaign names. Only an owner can make a link that shows them. We can only hide names we know. A nickname, a product or an unusual detail can still give a customer away, so open the link and read it before you send it.

**Slack or Teams.** Once [one of them](connect.md#slack) is connected, an owner can turn this on at the bottom of the page. An approval then posts the summary, up to five lines and a link to the app. Never a customer's name, a quote or a deal. It is sent once. If it isn't taken, the review stays approved and the page offers to send it again. While the [morning message](connect.md#one-morning-message) is on, the approval waits for it, as one line with a link. You can still send the short version by hand.

## Good to know

- If a tool's data arrives only after Monday's review was made, the review is made again the next morning, with all of the data. If someone has already changed or approved it, theirs stays.
- If Monday's review can't be made, the page says so, and owners get an alert. It is tried again the next morning, or you can make it by hand.
- A review keeps its numbers. When a call or person is deleted, their words go from old reviews too.

## Checking it

`npm run evals` makes the reviews of the sample's last seven weeks, five times each, from a recording in `evals/recorded-review.json`. The recording of December 30, 2026, with the real AI, got 35 of 35 right: seven stories in each of the five runs. With two earlier instructions, four and then two of the reviews had no usable text from the AI, because it ran out of room or named a channel next to the wrong number. The app shows the plain version then. We changed its instruction and gave it more room and time.

The checker has its own test, with 24 drafts broken on purpose. It refuses all of them.
