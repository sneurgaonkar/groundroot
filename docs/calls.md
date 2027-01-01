# Bring in your calls

Groundroot can read what customers say on your calls. It never records or joins a call. It takes transcripts that your recorder has made already, or files that you upload.

## Before the first one

Some US states only allow a recording when everyone on the call agrees. California, Florida, Illinois, Pennsylvania and Washington are among them, and a call can cross state lines. So an owner confirms two things first, on the **Voices** page or under **Settings, Calls**:

- Your company tells everyone on its calls that they are recorded, and gets their agreement.
- You keep out every call that holds patient data. Groundroot isn't built for it.

Until then, no transcript comes in, from anywhere. The activity log keeps who confirmed it and when. Ask your own lawyer what applies to you.

An owner can withdraw it under **Settings, Calls**. Then nothing new comes in, and Groundroot disconnects Fireflies and Fathom and forgets their keys. Calls that are here already stay until their time is over, or until you delete them.

## Three ways in

- **Fireflies** and **Fathom:** connect them with a key under Connections. [Connect your tools](connect.md#fireflies) has the steps. The first load brings 26 weeks, then new calls arrive every night.
- **Files:** press **Upload transcripts** on the Voices page.

### Upload files

You can choose several files at once: `.txt`, `.vtt`, `.srt`, `.sbv` (YouTube captions) or `.docx`, up to 5 MB each. Each part has to say who is speaking, such as `Maya Ortiz: How do you plan shifts today?`

You check each file before it is saved: the title, the day, the company, and who the customers are. Groundroot fills in what the file tells it. It doesn't guess the rest. If one file holds the same call as another, or you upload it twice, it is saved once.

A call that came from Fireflies or Fathom **and** from a file counts as two. Use one way for each call.

## Which company, and which deal

Groundroot compares the email domains of the guests with the companies in your CRM. It ignores your own domains, and free mail such as Gmail.

- **One company, one open deal on that day, or one opened in the 14 days after:** they are linked.
- **More than one fits:** the call waits under **Which deal was this about?** until an owner or editor picks one. Groundroot never picks for you.
- **None fits:** the call stays without a company. If it was in the last days, the next sync looks again, in case the company has reached your CRM since. After the first sync of a new CRM, it looks again at the calls of the last 26 weeks. For any other, open the call and choose the company.

An answer that a person gave is never changed by a later sync.

**Calls with only your own people** are not saved. If Groundroot can't tell whether a customer was there, it leaves the call out, and the Connections page lists it.

**Calls that give no quotes** are saved and marked "Left out": nobody came, fewer than 20 words were said, no customer is marked, or the transcript doesn't tell the speakers apart. [Voices](voices.md) lists them with the reason. If you say who the customers are, the call is read again.

## Who can read them

Owners and editors can read a transcript. Readers see that a call took place, and not what was said, unless an owner opens calls to them.

## How long they stay

Transcripts are deleted 180 days after the call. An owner can change that to anything from 7 to 730 days under **Settings, Calls**. It happens each night. The same number counts for [what was written in your CRM](connect.md#what-was-written-in-hubspot), if you copy that.

| Deleted | Stays |
| --- | --- |
| The words, the uploaded file and the copy for search | That the call took place, with its day, company and deal |
| Quotes that nobody marked safe to use | Quotes marked safe to use |

If a night's deletion fails, Home shows a red note.

## Delete one call

Open the call and press **Delete this call**. The transcript, its file, the search copy and **all** quotes go, the approved ones too. So do drafts, saved answers and answers in chats that repeat them, and suggestions for the Brain that stand on them. The call doesn't come back with the next sync. It can't be undone. Your recorder keeps its own copy, so delete it there too.

To delete everything that came from one recorder, or all uploaded files, open **Connections**.
