# 13. Reading Slack channels that an owner picked

**Decided:** December 2026. **Costly to undo:** no.

**What a team says in its product channel is often the first sign that a fact is old.** "Payroll went live this morning" stands in Slack days before anyone changes the Brain. So an owner can let Groundroot read chosen channels.

**It is a connection of its own.** The address that posts alerts and reviews ([decision 7](0007-posting-to-slack.md)) can't read, and stays as it is. For reading, the owner makes a second small app in their own Slack, from a description that we show. An app that a company makes for itself keeps Slack's normal limits. One that we offered to everybody would get [one request a minute](https://docs.slack.dev/apis/web-api/rate-limits/), and would hold everyone's sign-ins.

**It never asks for direct messages.** The app has no right to them, and the list of allowed requests refuses their IDs. Channels shared with another company are left out too, because those people never agreed to anything here.

**Three things have to be true before a channel is read:** someone invited the app, an owner picked the channel, and the notice stands in it. Only what is written after the notice is read.

**The notice is the second thing a connector writes.** Reading a room without telling it would be wrong, and a person who has to copy a text by hand forgets it. So an owner presses a button, and one fixed text goes to one picked channel. The text is in the code and nothing is added to it: no name, no number, no link from us. The list of allowed requests compares it letter by letter. We note that it is about to be posted before it leaves. If Slack doesn't answer, nothing is tried again by itself: the owner looks in the channel, and says that it is there or posts it once more.

**Only sentences are kept, and few of them.** Code picks those that name something from the approved facts together with a word such as "launched" or "asked". The rest is never saved, not even for a moment. A kept sentence has its channel, its time, a link, and whether the author keeps the product facts, sells, or neither. It goes after 90 days.

**Who said it counts.** Only someone whose account here says that they keep the product facts can say that a feature is live, as on a call. A person still approves every change.

**What it costs.** An app in Slack can have only the right to read all channels it is in, not single ones. So the token could read a channel that it was invited to and nobody picked. Our own list, not Slack's, keeps it out. Replies in threads aren't read, because each thread would be a request of its own.

**The same app sends notes, since January 2027.** An automation can write to a channel that someone picked, or to one person, so that a deal's owner hears of it and not a whole channel. We used the token that is there already, because a third app would be one more thing to set up and to lose. It needs one more right, `im:write`, to open a direct message. `chat:write`, `users:read` and `users:read.email` it had. Slack gives `users:read.email` only together with `users:read`, so we can't do without that one.

**Only the company's own people.** Before every note, Groundroot asks Slack whether the channel is shared, or whether the person is an active full member of this very Slack. If not, or if Slack doesn't say, nothing is sent. Guests who are in a normal channel do read what is posted there, and the page says so.

**An app without the new right keeps what it has:** it reads, and posts to channels. Only a direct message is refused, with the steps to add the right.
