# 7. Posting to Slack is the one thing a connector writes

**Decided:** December 2026. **Costly to undo:** no.

**Connectors only read, with one exception.** Groundroot posts its own short notes, such as "last night's sync failed", to one Slack channel. An alert that only shows inside the app is seen too late.

**The exception is as small as we could make it.** An owner makes a webhook address in their own Slack app. Slack ties that address to one channel, and it can do nothing but post there. Groundroot can't read messages, list channels, reply, edit, delete or post anywhere else, and no permission would let it. The text is ours and goes out as plain text, so it can't mention or alert people. A person who disconnects Slack stops the notes at once.

**The weekly review may go there too, if an owner turns it on.** Approving a review then posts its summary, up to five lines and a link to the app. Only approved text goes out. Customers' names are replaced, and quotes and deals stay out altogether, because we don't know who reads that channel. The review is marked as "being sent" before the note leaves, so two approvals at once send one. If Slack doesn't answer in time, we don't try again by ourselves: a person looks in the channel and decides. The approval stands either way.

**The address is a key.** It is encrypted like one and never shown again. Only an address that starts with `https://hooks.slack.com/services/` is accepted, that is checked again right before each note, and a redirect is never followed. Slack has no way to check an address without posting, so connecting posts one first note.

**When the address stops working,** Slack shows as "needs attention" on the Connections page, and Groundroot stops trying.

**A note is sent once.** Slack can't tell a repeated request from a second note. After a time-out we don't know if it arrived, so a repeat may show twice.

**Each connection's settings are encrypted together with its key.** The picked website and the brand words sit in the same encrypted field as the key, in the source's own row. They need no database change, they disappear together with the key, and someone with a copy of the database can't read them. The cost: we can't search by them.

*Added in January 2027: **Microsoft Teams gets the same notes, if an owner connects it.** Microsoft has retired the old webhooks of Teams, so the address now comes from a workflow in Teams' own Workflows app ([Microsoft's guide](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook)). The same rules hold: the address is a key, its form is checked when it is pasted and right before each note, a redirect is never followed, and connecting posts one first note. The note is one card of plain text and links, so it can't mention anyone.*

*Three things differ. The workflow has to take requests from anyone who has the address, because Groundroot can't sign in to Microsoft. Teams only says that the workflow took the note, and not that it stands in the channel, so the app never claims more than that. And whoever can edit the workflow in Teams can change where the notes go.*

*With both connected, each gets every note once. If one doesn't take it, the other still gets it, and trying again reaches only the one that missed it. For that, Groundroot keeps which tool took which note, by ID and without its text, for 30 days.*

*Added in December 2026: automations post here too, in fixed wording ([decision 12](0012-changing-deals-in-hubspot.md)). A deal's name is in a note only where someone chose that.*

*Changed in January 2027: with the app of [decision 13](0013-reading-slack-channels.md), a note of an automation can also go to another channel or to a teammate. This address stays as it is.*

*Changed in December 2026: until [decision 9](0009-our-own-connections.md), notes went through a connection platform, whose permission in Slack was far wider.*
