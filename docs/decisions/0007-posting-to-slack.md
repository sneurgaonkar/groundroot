# 7. Posting to Slack is the one thing a connector writes

**Decided:** December 2026. **Costly to undo:** no.

**Connectors only read, with one exception.** Groundroot posts its own short notes, such as "last night's sync failed", to one Slack channel. An alert that only shows inside the app is seen too late.

**The exception is as small as we could make it.** An owner picks the channel, and the check right before the request leaves compares the channel with that choice. The text is ours and goes out as plain text, so it can't mention or alert people. Groundroot can't read messages, reply, edit, delete or post anywhere else. A person who disconnects Slack stops the notes at once.

**Slack's own permission is wider than that.** The connection platform's Slack sign-in also allows reading messages and managing channels, and we can't ask it for less. Our list of allowed actions refuses all of it, and the owner reads this before signing in. To post at all, Groundroot's space on the platform has to allow writing. For the other tools the platform is told "read only" with every request, on top of our own list.

**A note is sent once.** Slack can't tell a repeated request from a second note. After a time-out we don't know if it arrived, so a repeat may show twice.

**Each connection's settings are encrypted together with its key.** The picked channel or website, the brand words and the connection's random name on the platform sit in the same encrypted field as the key, in the source's own row. They need no database change, they disappear together with the key, and someone with a copy of the database can't read them. The cost: we can't search by them.

**The platform's own key is one more row in `sources`.** It is marked "disconnected", because it never syncs and must never count as late.
