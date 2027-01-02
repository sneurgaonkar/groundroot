# Security check: the whole list

Every level 1 and level 2 requirement of [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0), with our answer and where to see it. The topics are in our own words: the number leads to the exact text. [The summary](security-check.md) has the counts, the gaps and what a check by ourselves can't show.

- **Yes:** the code or a test shows it.
- **No:** a gap, or something we could not prove. Bold words say what is missing.
- **Not needed:** with the reason.

## 1. Text and code injection

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 1.1.1 | 2 | Decoding input once | Yes | Bodies are parsed once, then checked: `src/core/http.ts` `readJson`, `check`. Parts of an address are decoded by the router |
| 1.1.2 | 2 | Encoding at the last step | Yes | React writes text, Drizzle binds values, the runtime writes JSON. No code joins them by hand |
| 1.2.1 | 1 | Safe output in pages and headers | Yes | React only, no raw HTML in `src/web/parts.tsx` or elsewhere. File names in headers are our own: `src/ops/backup.ts` |
| 1.2.2 | 1 | Safe addresses | Yes | `encodeURIComponent` in `src/web/api.ts`. Links in documents only http, https and mail: `safeLink` in `src/web/markdown.ts` |
| 1.2.3 | 1 | Safe JavaScript and JSON | Yes | No script is built from data. The content rules block one that is: `test/browser/look.spec.ts` |
| 1.2.4 | 1 | Database injection | Yes | Typed text is always bound. Search syntax is taken out: "nothing typed is read as search syntax" in `src/ask/periods.test.ts` |
| 1.2.5 | 1 | Commands to the operating system | Not needed | Because a Worker has no operating system to give commands to |
| 1.2.6 | 2 | LDAP | Not needed | Because there is none |
| 1.2.7 | 2 | XPath | Not needed | Because there is none |
| 1.2.8 | 2 | LaTeX | Not needed | Because there is none |
| 1.2.9 | 2 | Text inside search patterns | Yes | Patterns are fixed, or their text is escaped: `src/ai/verify.ts` |
| 1.3.1 | 1 | HTML from an editor | Not needed | Because there is no HTML editor. Documents are Markdown, see 1.3.5 |
| 1.3.2 | 1 | Running text as code | Yes | No `eval` or `new Function` in `src`, and the content rules forbid it: `src/web/public/_headers` |
| 1.3.3 | 2 | Cleaning before a risky place | Yes | `cleanText` in `src/brain/values.ts`, `csvCell` in `src/ops/audit.ts`, notes to Slack in `src/connectors/slack/index.ts` and to Teams in `src/connectors/teams/card.ts` |
| 1.3.4 | 2 | Uploaded pictures with scripts | Not needed | Because nobody can upload a picture |
| 1.3.5 | 2 | Markdown and similar | Yes | Drawn part by part, never as HTML: `src/web/markdown.ts` |
| 1.3.6 | 2 | Requests to addresses someone typed | Yes | Protocol, port and name are checked, also after a redirect: `publicAddress` in `src/brain/website.ts`, `src/brain/website.test.ts` |
| 1.3.7 | 2 | Templates | Yes | The AI's text has numbered gaps that code fills, and anything else is refused: `src/ai/verify.ts` |
| 1.3.8 | 2 | JNDI | Not needed | Because there is none |
| 1.3.9 | 2 | Memcache | Not needed | Because there is none |
| 1.3.10 | 2 | Format strings | Not needed | Because the language has none that can do harm |
| 1.3.11 | 2 | Mail servers | Not needed | Because the app sends no email |
| 1.4.1 | 2 | Safe use of memory | Not needed | Because the language manages memory |
| 1.4.2 | 2 | Numbers out of range | Yes | Schemas give ranges, and odd amounts are refused: `src/connectors/money.test.ts` |
| 1.4.3 | 2 | Freeing memory | Not needed | Because the language manages memory |
| 1.5.1 | 1 | XML readers | Not needed | Because the app reads no XML |
| 1.5.2 | 2 | Turning text back into objects | Yes | Only JSON, then a schema. Saved values are checked again: `src/core/http.ts`, `src/brain/facts.ts` |

## 2. Input and business rules

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 2.1.1 | 1 | Rules for input written down | Yes | `docs/security-rules.md`, and every field in `src/core/contract.ts` |
| 2.1.2 | 2 | Rules for things that belong together | Yes | `docs/security-rules.md` |
| 2.1.3 | 2 | Limits written down | Yes | `docs/security-rules.md`, compared with the code by `scripts/security-docs.test.mjs` |
| 2.2.1 | 1 | Checking input | Yes | `src/core/http.ts` checks every body and query. "bad, oversized and non-JSON input" in `src/core/http.test.ts` |
| 2.2.2 | 1 | Checking on the server | Yes | The same schemas run in the Worker: `src/core/http.ts` |
| 2.2.3 | 2 | Checking combinations | Yes | `src/connectors/csv/import.test.ts`, `src/brain/approval.test.ts` |
| 2.3.1 | 1 | Steps in order | Yes | The code comes only after the password: `src/core/auth/two-step.test.ts`. Import only after upload: `src/connectors/csv/routes.test.ts` |
| 2.3.2 | 2 | Limits of the business | Yes | Last owner, own reset, one export at a time: `src/core/auth/people.test.ts`, `src/your-data/export.test.ts` |
| 2.3.3 | 2 | All or nothing | Yes | `changeIf` in `src/core/auth/guard.ts` puts checks and changes in one batch |
| 2.3.4 | 2 | Nothing used twice | Yes | "one invite used many times at once makes one account": `src/core/auth/links.test.ts`, `src/core/auth/two-step.test.ts` |
| 2.4.1 | 2 | Limits against machines | **No** | Sign-in, AI, uploads, exports and syncs have limits: `src/core/limits.ts`. **Reading pages has none**, so someone signed in can copy all they may see at full speed |

## 3. In the browser

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 3.2.1 | 1 | Answers opened in the wrong place | Yes | API answers allow nothing in a page, and files are sent as downloads: `src/core/http.ts` `API_HEADERS`, `src/ops/audit.ts` |
| 3.2.2 | 1 | Text shown as text | Yes | React only. The content rules are the second line: `test/browser/look.spec.ts` |
| 3.3.1 | 1 | Cookies only over https | Yes | "the cookie is locked down" in `src/core/auth/sign-in.test.ts` |
| 3.3.2 | 2 | Cookies and other websites | Yes | `SameSite=Lax`, and each change must come from our own address: `src/core/auth/session.ts` |
| 3.3.3 | 2 | Cookies tied to this address | Yes | `__Host-` on both: `src/core/auth/two-step.test.ts` |
| 3.3.4 | 2 | Cookies closed to scripts | Yes | `HttpOnly`, and the value is never in a body: `src/core/auth/sessions.test.ts` |
| 3.4.1 | 1 | Browsers told to stay on https | **No** | One year, on every answer: `src/core/pages.test.ts`. **Subdomains are not included**, see the decisions |
| 3.4.2 | 1 | Answers for other websites | Yes | No answer has a header that opens it to another website: `src/core/http.ts` |
| 3.4.3 | 2 | Content rules | Yes | Nothing by default, scripts only from our own address: `src/web/public/_headers`, `test/browser/look.spec.ts` |
| 3.4.4 | 2 | No guessing of file types | Yes | On pages, files, the API and our own 404: `src/core/pages.test.ts` |
| 3.4.5 | 2 | What other websites learn from links | Yes | `no-referrer` everywhere: `src/web/public/_headers`, `src/core/http.ts` |
| 3.4.6 | 2 | Not shown inside other pages | Yes | `frame-ancestors 'none'` everywhere: `src/web/public/_headers`, `src/core/http.ts` |
| 3.5.1 | 1 | Changes asked for by other websites | Yes | `checkOrigin` in `src/core/http.ts`, tested in `src/core/http.test.ts` |
| 3.5.2 | 1 | Requests that skip the browser's check | Yes | The same check runs for each request, and a body must be JSON: `src/core/http.ts` |
| 3.5.3 | 1 | Changes only with changing methods | Yes | No GET route changes data. Downloads add a line to the log: `src/core/contract.ts` |
| 3.5.4 | 2 | Each app on its own address | Yes | One app. Staging has another name: `wrangler.jsonc`, checked by `scripts/check-repo.mjs` |
| 3.5.5 | 2 | Messages between windows | Not needed | Because the app listens to none |
| 3.7.1 | 2 | No outdated browser parts | Yes | Plain web pages, no plug-ins: `src/web/public/_headers` allows none |
| 3.7.2 | 2 | Sending people elsewhere | Yes | "Back" only leads inside the app: `src/web/back.ts`. Links to the tools are fixed in the code: `src/modules/connections/connections.test.ts` |

## 4. API

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 4.1.1 | 1 | Right content type | Yes | `src/core/http.ts`, `src/ops/audit.ts`, `src/your-data/routes.ts`. JSON has no character set of its own to name |
| 4.1.2 | 2 | No quiet move to https for programs | Yes | The API refuses plain http, pages are sent on: `src/core/pages.test.ts`. *Fixed in this check* |
| 4.1.3 | 2 | Headers set on the way | Yes | Only `cf-connecting-ip`, which Cloudflare sets itself. Forwarded headers are never read: "a made-up host header" in `src/core/auth/links.test.ts` |
| 4.2.1 | 2 | Where one request ends | **No** | **Not proven.** Cloudflare reads the raw requests, and our code never sees them |
| 4.3.1 | 2 | GraphQL limits | Not needed | Because there is no GraphQL |
| 4.3.2 | 2 | GraphQL details | Not needed | Because there is no GraphQL |
| 4.4.1 | 1 | WebSocket encryption | Not needed | Because there are no WebSockets |
| 4.4.2 | 2 | WebSocket origin | Not needed | Because there are no WebSockets |
| 4.4.3 | 2 | WebSocket sessions | Not needed | Because there are no WebSockets |
| 4.4.4 | 2 | WebSocket sign-in | Not needed | Because there are no WebSockets |

## 5. Files

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 5.1.1 | 2 | File rules written down | Yes | `docs/security-rules.md` |
| 5.2.1 | 1 | File size | Yes | Counted while reading: "refused before it is read to the end" in `src/connectors/csv/table.test.ts` |
| 5.2.2 | 1 | File type | Yes | Judged by content. The name isn't even sent for tables: `src/connectors/csv/text.ts`, `src/brain/transfer.test.ts` |
| 5.2.3 | 2 | Packed files | Yes | "a small file that unpacks to a huge one stops at the limit" in `src/brain/transfer.test.ts` |
| 5.3.1 | 1 | Uploads never run | Yes | Stored encrypted, with no address of their own: `src/connectors/csv/store.ts` |
| 5.3.2 | 1 | Paths | Yes | Made from our own IDs. IDs from outside must fit a pattern: `src/connectors/csv/store.ts`, `src/ops/backup.ts` |
| 5.4.1 | 2 | Names of downloads | Yes | Set by us on every file: `src/ops/backup.ts`, `src/your-data/routes.ts` |
| 5.4.2 | 2 | Names inside headers | Yes | Fixed words, dates and checked IDs only: `src/ops/backup.ts` |
| 5.4.3 | 2 | Virus scan | Not needed | Because no uploaded file is handed out again as it came. The export gives back only the text of its table |

## 6. Signing in

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 6.1.1 | 1 | Guessing and lock-outs written down | **No** | The limits are in `docs/security-rules.md`. **They don't stop someone from locking a person out on purpose** |
| 6.1.2 | 2 | Words not allowed in passwords | Yes | `docs/security-rules.md` and `src/core/auth/passwords.ts`. *Fixed in this check* |
| 6.1.3 | 2 | All ways in written down | Yes | `docs/security-rules.md` |
| 6.2.1 | 1 | Shortest password | Yes | 12: `src/core/contract.ts` |
| 6.2.2 | 1 | Changing it | Yes | `src/core/auth/sign-in.test.ts` |
| 6.2.3 | 1 | Changing it takes the old one | Yes | Also for an owner, who can't make a reset link for themselves: `src/core/auth/sessions.test.ts`. *Fixed in this check* |
| 6.2.4 | 1 | Common passwords | **No** | Rules catch the usual patterns: `src/core/auth/passwords.test.ts`. **There is no list of the 3,000 most used ones** |
| 6.2.5 | 1 | Any characters | Yes | `src/core/contract.ts`. Other alphabets are tested in `src/core/auth/passwords.test.ts` |
| 6.2.6 | 1 | Hidden while typing | Yes | `PasswordField` in `src/web/form.tsx`, with a button to show it |
| 6.2.7 | 1 | Pasting and password managers | Yes | Nothing blocks them, and fields are named for them: `src/web/form.tsx` |
| 6.2.8 | 1 | Checked as typed | Yes | Not cut or changed: `src/core/contract.ts`. The library only evens out two ways to write the same letter |
| 6.2.9 | 2 | Long passwords | Yes | Up to 128: `src/core/contract.ts` |
| 6.2.10 | 2 | No forced change | Yes | There is no such rule: `docs/security-rules.md` |
| 6.2.11 | 2 | Words from around you | Yes | "it holds wherever a password is chosen" in `src/core/auth/passwords.test.ts`. *Fixed in this check* |
| 6.2.12 | 2 | Leaked passwords | **No** | **Not checked.** See the decisions |
| 6.3.1 | 1 | Stopping guesses | Yes | "guesses sent all at once can't get past the limit" in `src/core/auth/sign-in.test.ts` |
| 6.3.2 | 1 | No default accounts | Yes | The first account is made at setup: `src/core/auth/setup-code.test.ts`. The sample company has none: `sample/load.ts` |
| 6.3.3 | 2 | A second factor for everyone | **No** | Owners and editors must: `test/owner-gate.test.ts`. **Readers may, but don't have to** |
| 6.3.4 | 2 | No hidden way in | Yes | All five in `docs/security-rules.md`. Each address and role is tried in `src/core/auth/access.test.ts` |
| 6.4.1 | 1 | First passwords and codes | Yes | People choose their own. Links are 256 random bits, work once and run out: `src/core/auth/links.test.ts` |
| 6.4.2 | 1 | No secret questions | Yes | There are none: `src/core/contract.ts` |
| 6.4.3 | 2 | Forgotten password | Yes | A reset link leads to the code, not past it: `src/core/auth/two-step.test.ts` |
| 6.4.4 | 2 | Lost phone | Yes | Another owner has to confirm who it is, as for an invite. Every owner sees a note: `src/core/auth/two-step.test.ts` |
| 6.5.1 | 2 | Codes work once | Yes | "even in two browsers at the same moment" in `src/core/auth/two-step.test.ts` |
| 6.5.2 | 2 | Backup codes hashed | **No** | **Encrypted, not hashed**: `src/core/auth/two-step.ts`. They have 50 bits |
| 6.5.3 | 2 | Codes from good randomness | Yes | `crypto.getRandomValues`: `src/core/auth/two-step.ts`, `src/core/auth/totp.ts` |
| 6.5.4 | 2 | Codes long enough | Yes | 50 bits for a backup code: `src/core/auth/two-step.ts` |
| 6.5.5 | 2 | Codes run out fast | **No** | **One is taken for about 90 seconds**, not 30: `src/core/auth/totp.ts` |
| 6.6.1 | 2 | Codes by phone or text | Not needed | Because none are sent |
| 6.6.2 | 2 | A code belongs to one sign-in | Yes | "can't be made up or moved" in `src/core/auth/two-step.test.ts` |
| 6.6.3 | 2 | Guessing codes | Yes | 10 in 15 minutes and 30 a day: `src/core/auth/two-step.test.ts` |
| 6.8.1 | 2 | Several sign-in providers | Not needed | Because people sign in only here |
| 6.8.2 | 2 | Signed sign-in messages | Not needed | Because people sign in only here |
| 6.8.3 | 2 | SAML | Not needed | Because people sign in only here |
| 6.8.4 | 2 | Strength of an outside sign-in | Not needed | Because people sign in only here |

## 7. Sessions

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 7.1.1 | 2 | Session times written down | Yes | With the reasons for being longer than NIST: `docs/security-rules.md` |
| 7.1.2 | 2 | How many sessions | Yes | No limit, and why: `docs/security-rules.md` |
| 7.1.3 | 2 | Sessions shared with other systems | Not needed | Because there are none |
| 7.2.1 | 1 | Checked on the server | Yes | `getActor` in `src/core/auth/session.ts` asks the database each time |
| 7.2.2 | 1 | New value for each session | Yes | `src/core/auth/sessions.test.ts` |
| 7.2.3 | 1 | Values nobody can guess | Yes | At least 190 random bits, and signed: `src/core/auth/session.ts` |
| 7.2.4 | 1 | New value after signing in | Yes | "signing in again replaces the session" in `src/core/auth/sign-in.test.ts`. Also after a new password or a change to two-step sign-in: `src/core/auth/sessions.test.ts`. *Fixed in this check* |
| 7.3.1 | 2 | Ends without use | Yes | 24 hours: `src/core/auth/sign-in.test.ts` |
| 7.3.2 | 2 | Ends in any case | Yes | 7 days: `src/core/auth/sign-in.test.ts` |
| 7.4.1 | 1 | Over means over | Yes | "a copy of the cookie doesn't work either" in `src/core/auth/sign-in.test.ts` |
| 7.4.2 | 1 | Removed people | Yes | Their sessions go with the account: `src/core/auth/people.test.ts` |
| 7.4.3 | 2 | Others end after a change | Yes | It happens by itself: `src/core/auth/sessions.test.ts` |
| 7.4.4 | 2 | "Sign out" easy to find | Yes | On every page, behind your initials on the top right and in the box that opens with Command and K: `src/web/account.tsx`, `test/browser/flows.spec.ts`, `test/browser/palette.spec.ts` |
| 7.4.5 | 2 | An owner ends someone's sessions | Yes | "an owner signs someone out everywhere" in `src/core/auth/sessions.test.ts`. *Fixed in this check* |
| 7.5.1 | 2 | Password again for sensitive changes | Yes | Password, and code where there is one: `src/core/auth/two-step.test.ts`, `src/core/auth/sessions.test.ts`. An email can't be changed |
| 7.5.2 | 2 | Seeing and ending your sessions | **No** | You see them, and ending one takes the password: `src/core/auth/sessions.test.ts`. **Signing out everywhere doesn't ask for it, on purpose** |
| 7.6.1 | 2 | Sessions of a sign-in provider | Not needed | Because people sign in only here |
| 7.6.2 | 2 | No session without you | Yes | Only setup, sign-in and a private link start one: `src/core/auth/access.test.ts` |

## 8. Who may do what

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 8.1.1 | 1 | Who may do what, written down | Yes | `docs/security-rules.md` and `src/core/contract.ts` |
| 8.1.2 | 2 | Who may see which field, written down | Yes | `docs/security-rules.md` |
| 8.2.1 | 1 | Access to each action | Yes | "every address lets in the roles it names and nobody else" in `src/core/auth/access.test.ts`, `src/core/http.test.ts` |
| 8.2.2 | 1 | Access to each item | Yes | Answers: `src/ask/ask.test.ts`. Sessions: `src/core/auth/sessions.test.ts`. The rest belongs to the whole workspace |
| 8.2.3 | 2 | Access to each field | Yes | Readers don't get quotes, drafts or older versions: `src/ask/ask.test.ts`, `src/brain/transfer.test.ts` |
| 8.3.1 | 1 | Decided on the server | Yes | `src/core/http.ts`. A role that changes on the way counts: `src/core/auth/access.test.ts`. A closed page answers like one that doesn't exist: `src/core/min-role.test.ts` |
| 8.4.1 | 2 | Customers kept apart | Not needed | Because each install holds one company |

## 9. Signed values

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 9.1.1 | 1 | Signed values are checked | Yes | Signed answers: `src/ask/saved.ts`. Two-step setup: `src/core/auth/two-step.test.ts` |
| 9.1.2 | 1 | Only our own method | Yes | One method, fixed in `src/core/crypto.ts`. The value can't name another |
| 9.1.3 | 1 | Only our own key | Yes | Made from our secret: `src/core/crypto.ts`. The value can't name a key |
| 9.2.1 | 1 | Only while valid | Yes | Two-step setup runs out after 15 minutes: `src/core/auth/two-step.test.ts`. A signed answer states no time |
| 9.2.2 | 2 | Only for its purpose | Yes | Each purpose has its own key: `src/core/crypto.ts` |
| 9.2.3 | 2 | Only for this app | Yes | The keys come from this install's secret: `src/core/crypto.ts` |
| 9.2.4 | 2 | One key for one place | Yes | Bound to the person, and for setup to the session: `src/ask/saved.ts`, `src/core/auth/two-step.ts` |

## 10. OAuth and OpenID

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 10.1.1 | 2 | Access tokens stay on the server | Yes | Google's token stays in memory for one run. Keys are encrypted and never go to the browser: `src/connectors/google/call.ts`, `src/connectors/routes.test.ts` |
| 10.1.2 | 2 | Answers belong to the request | Not needed | Because nobody signs in to a tool through us. An owner pastes a key, and no codes or return addresses exist |
| 10.2.1 | 2 | Sign-in started by another website | Not needed | Because nobody signs in to a tool through us. An owner pastes a key, and no codes or return addresses exist |
| 10.2.2 | 2 | Mixed-up providers | Not needed | Because Google is the only one that gives us a token, at one fixed address |
| 10.3.1 | 2 | Tokens meant for us | Yes | Access names our address: `src/assistant/sign-in.test.ts` |
| 10.3.2 | 2 | Rights inside tokens | Yes | The role is read from the database at each question, and there is only one right: `src/assistant/sign-in.test.ts` |
| 10.3.3 | 2 | People inside tokens | Yes | Access leads to one row with one person: `src/assistant/keys.ts` |
| 10.3.4 | 2 | Strength inside tokens | Not needed | Because our own sign-in asked for the second step before anything was given |
| 10.4.1 | 1 | Return addresses | Yes | The program's own list, letter by letter: `src/assistant/sign-in.test.ts` |
| 10.4.2 | 1 | Codes used once | Yes | A second use ends the connection: `src/assistant/sign-in.test.ts` |
| 10.4.3 | 1 | Codes run out | Yes | After a minute: `src/assistant/sign-in.test.ts` |
| 10.4.4 | 1 | Allowed flows | Yes | A code and its renewal, nothing else: `src/assistant/sign-in.test.ts` |
| 10.4.5 | 1 | Reused refresh tokens | Yes | Each works once, and a second use ends the connection: `src/assistant/sign-in.test.ts` |
| 10.4.6 | 2 | Stolen codes | Yes | PKCE with S256 for everyone: `src/assistant/sign-in.test.ts` |
| 10.4.7 | 2 | Apps that register themselves | Not needed | Because programs can't register here. Each describes itself at its own web address, see `docs/decisions/0016-signing-in-an-assistant.md` |
| 10.4.8 | 2 | Refresh tokens run out | Yes | 30 days without use, a year at most: `src/assistant/sign-in.test.ts` |
| 10.4.9 | 2 | Taking tokens back | Yes | By the person, an owner or the program: `src/assistant/sign-in.test.ts` |
| 10.4.10 | 2 | Apps prove who they are | Not needed | Because all of them are public programs without a secret. Their web address and PKCE take its place |
| 10.4.11 | 2 | Only the rights needed | Yes | There is one right, to read: `src/assistant/sign-in.test.ts` |
| 10.5.1 | 2 | Replayed ID tokens | Not needed | Because nobody signs in here with an outside account |
| 10.5.2 | 2 | Stable user IDs | Not needed | Because nobody signs in here with an outside account |
| 10.5.3 | 2 | False provider details | Not needed | Because nobody signs in here with an outside account |
| 10.5.4 | 2 | ID tokens for us | Not needed | Because nobody signs in here with an outside account |
| 10.5.5 | 2 | Sign-out sent by the provider | Not needed | Because nobody signs in here with an outside account |
| 10.6.1 | 2 | Allowed answers | Not needed | Because nobody signs in to another app with a Groundroot account |
| 10.6.2 | 2 | Forced sign-out | Not needed | Because nobody signs in to another app with a Groundroot account |
| 10.7.1 | 2 | Asking for consent | Yes | Each time, for every program: `src/assistant/sign-in.test.ts` |
| 10.7.2 | 2 | Clear consent | Yes | The program's web address, what it can read and for how long: `src/web/pages/assistant-allow.tsx` |
| 10.7.3 | 2 | Taking consent back | Yes | On the page Your AI assistant: `src/assistant/sign-in.test.ts` |

## 11. Encryption

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 11.1.1 | 2 | Rules for keys over their life | **No** | Written down in `docs/security-rules.md`. **There is no way to replace the main key** |
| 11.1.2 | 2 | List of keys and methods | Yes | `docs/security-rules.md` |
| 11.2.1 | 2 | Proven code | Yes | The runtime's WebCrypto and Better Auth: `src/core/crypto.ts`, `src/core/auth/session.ts`. The code from the phone is checked against a published example in `src/core/auth/totp.test.ts` |
| 11.2.2 | 2 | Able to change methods and keys | **No** | **Not yet.** One method, no version for the key: `src/core/crypto.ts` |
| 11.2.3 | 2 | Strong enough | **No** | 256-bit keys of our own: `src/core/crypto.ts`. 160 bits for the phone's key: `src/core/auth/totp.ts`. **Google makes the keys of service accounts with RSA 2048, about 112 bits, and the point asks for 128:** `src/connectors/google/key.ts` |
| 11.3.1 | 1 | No weak modes | Yes | Only GCM: `src/core/crypto.ts` |
| 11.3.2 | 1 | Approved ciphers | Yes | AES-256-GCM: `src/core/crypto.ts`. XChaCha20-Poly1305 for two-step keys, from Better Auth |
| 11.3.3 | 2 | Changes are noticed | Yes | "a broken, cut or changed one" is refused: `src/ops/restore.test.ts`, `src/core/core.test.ts` |
| 11.4.1 | 1 | Good hash functions | Yes | SHA-256: `src/core/crypto.ts`. SHA-1 only inside the phone's code, where it is still fine |
| 11.4.2 | 2 | Password hashing | **No** | scrypt with a salt, but **with less work than current advice**: a setting of Better Auth, see the decisions |
| 11.4.3 | 2 | Hashes for signatures | Yes | HMAC with SHA-256: `src/core/crypto.ts` |
| 11.4.4 | 2 | Keys made from a password | **No** | PBKDF2 with **100,000 rounds, less than current advice**, for a secret of 32 characters or more: `src/core/crypto.ts` |
| 11.5.1 | 2 | Randomness | Yes | `crypto.getRandomValues` for all that must stay secret: `src/core/ids.ts`. IDs aren't treated as secrets |
| 11.6.1 | 2 | Making keys and signatures | Yes | WebCrypto only, no key pairs: `src/core/crypto.ts` |

## 12. Secure connections

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 12.1.1 | 1 | New TLS only | Yes | The app refuses 1.0 and 1.1: `src/core/pages.test.ts`. *Fixed in this check* |
| 12.1.2 | 2 | Strong ciphers | **No** | **Not proven.** Cloudflare picks them, by your domain's settings |
| 12.1.3 | 2 | Client certificates | Not needed | Because there are none |
| 12.2.1 | 1 | Encrypted for everyone | Yes | `src/core/pages.test.ts` |
| 12.2.2 | 1 | A trusted certificate | Yes | `scripts/smoke.mjs` checks the live address after a deploy, and fails without one |
| 12.3.1 | 2 | Encrypted in and out | Yes | Only https goes out: `src/connectors/send.ts`, `src/brain/website.ts`. The rest are Cloudflare's own links |
| 12.3.2 | 2 | Checking other certificates | Yes | The runtime does, and no code turns it off: `src/connectors/send.ts` |
| 12.3.3 | 2 | Encrypted between our parts | Not needed | Because there is one Worker, with no http between parts |
| 12.3.4 | 2 | Certificates between our parts | Not needed | Because there is one Worker, with no http between parts |

## 13. Setup and secrets

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 13.1.1 | 2 | Connections written down | Yes | `docs/security-rules.md` |
| 13.2.1 | 2 | Parts prove who they are | Yes | Cloudflare ties databases and files to this Worker, without passwords: `wrangler.jsonc` |
| 13.2.2 | 2 | Only the rights needed | Yes | The Worker reaches only its own database, files and queues: `wrangler.jsonc`, `scripts/check-repo.mjs` |
| 13.2.3 | 2 | No default passwords | Yes | Deploys refuse without real ones: `scripts/deploy.mjs`. A short secret is refused: `src/core/core.test.ts` |
| 13.2.4 | 2 | List of places we may call | **No** | Fixed for tools: `src/connectors/allowed.ts`, tested in `src/connectors/allowed.test.ts` and `src/copy-out/allowed.test.ts`. **Reading a website may go to any public one** |
| 13.2.5 | 2 | The same, set on the server | **No** | **Workers have no such setting.** Only our code limits it: `src/brain/website.ts` |
| 13.3.1 | 2 | Secrets in a safe | Yes | Cloudflare's secret store. None in the code: `.github/workflows/ci.yml` scans each change |
| 13.3.2 | 2 | Few can read secrets | Yes | Only this Worker. Tools' keys are encrypted for their own row: `src/connectors/settings.ts` |
| 13.4.1 | 1 | No source history online | Yes | Only `dist/web` is served: `wrangler.jsonc` |
| 13.4.2 | 2 | No debug mode | Yes | There is none. Errors show a code: `src/core/http.test.ts` |
| 13.4.3 | 2 | No folder lists | Yes | An unknown address gets the start page or a 404: `src/core/pages.test.ts` |
| 13.4.4 | 2 | No TRACE | Yes | Only named methods answer: `src/core/http.ts` |
| 13.4.5 | 2 | No inside pages open | Yes | `/healthz` says only "ok" and the version, on purpose: `src/ops/watching.test.ts` |

## 14. Protecting data

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 14.1.1 | 2 | Data sorted by how sensitive it is | Yes | `docs/security-rules.md`, `docs/privacy.md` |
| 14.1.2 | 2 | Rules for each kind | Yes | `docs/security-rules.md`, `docs/privacy.md` |
| 14.2.1 | 1 | Nothing sensitive in addresses | Yes | Emails, questions and tokens go in the body, and link tokens after the `#`: `src/core/contract.ts`, `src/core/auth/links.ts` |
| 14.2.2 | 2 | Nothing sensitive in shared caches | Yes | `no-store` on every API answer: `src/core/http.ts` |
| 14.2.3 | 2 | Nothing to trackers | Yes | "nothing from another website" in `test/browser/look.spec.ts` |
| 14.2.4 | 2 | The rules are followed | Yes | `test/leak.test.ts`, `src/your-data/person.test.ts`, `src/your-data/export.test.ts` |
| 14.3.1 | 1 | Page cleared after sign-out | Yes | Also in another tab, once it is looked at: `test/browser/flows.spec.ts`. What a tab remembers goes too: `test/browser/kept.spec.ts`. *Fixed in this check.* A screen nobody touches keeps showing its page |
| 14.3.2 | 2 | Not kept by the browser | Yes | `no-store`: `src/core/http.ts`, `src/core/pages.test.ts` |
| 14.3.3 | 2 | Nothing left in browser storage | Yes | The app writes only its cookies: `src/core/auth/session.ts`. Loaded pages are only in the memory of the tab: `src/web/kept.ts` |

## 15. Code and packages

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 15.1.1 | 1 | Time frames for fixing packages | **No** | **None promised**: `SECURITY.md` |
| 15.1.2 | 2 | List of packages | Yes | `package-lock.json`, `THIRD_PARTY_NOTICES.md`, checked by `scripts/check-licenses.mjs` |
| 15.1.3 | 2 | Heavy work written down | Yes | `docs/security-rules.md` |
| 15.2.1 | 1 | No package past its time frame | **No** | **Can't be said without time frames.** Each change is scanned for known problems: `.github/workflows/ci.yml` |
| 15.2.2 | 2 | Heavy work kept in check | Yes | Steps, locks and queues: `src/sync/load.test.ts`, `src/your-data/size.test.ts` |
| 15.2.3 | 2 | Only what is needed online | Yes | Tests, scripts and templates aren't in the Worker: `src/worker.ts`, `src/routes.ts`. The sample company is a feature |
| 15.3.1 | 1 | Only the fields needed | Yes | Each answer is built field by field: `src/core/auth/people.ts`. `src/core/contract.ts` says which |
| 15.3.2 | 2 | Redirects not followed | Yes | `src/connectors/send.ts`. For websites each one is checked: `src/brain/website.test.ts` |
| 15.3.3 | 2 | No extra fields taken | Yes | Schemas drop unknown ones, and routes name what they save: `src/core/auth/people.ts` |
| 15.3.4 | 2 | The real internet address | Yes | `cf-connecting-ip` in `src/core/http.ts` |
| 15.3.5 | 2 | Strict types | Yes | TypeScript in strict mode, schemas at each border: `src/core/contract.ts` |
| 15.3.6 | 2 | Prototype pollution | Yes | Maps and `Object.hasOwn` where names come from outside: `src/core/log.ts`, `src/connectors/csv/routes.ts` |
| 15.3.7 | 2 | Same name sent twice | Yes | Path, query, body and headers are read apart, and a schema wants one value: `src/core/http.ts` |

## 16. Logs and errors

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 16.1.1 | 2 | List of logs | Yes | `docs/security-rules.md` |
| 16.2.1 | 2 | Who, what, when, where | Yes | `src/core/audit.ts`. App lines have a route, a reference and an ID: `src/core/http.ts` |
| 16.2.2 | 2 | One clock | Yes | Cloudflare's, saved in UTC: `src/db/schema.ts` |
| 16.2.3 | 2 | Only the known logs | Yes | One logger: `src/core/log.ts`. `test/leak.test.ts` watches every other way out |
| 16.2.4 | 2 | Machines can read them | Yes | One line of JSON each: `src/core/log.ts` |
| 16.2.5 | 2 | Nothing sensitive in logs | Yes | `test/leak.test.ts` plants text and looks for it |
| 16.3.1 | 2 | Sign-ins are logged | Yes | Good and refused, first and second step: `src/core/auth/access.test.ts`, `src/core/auth/two-step.test.ts` |
| 16.3.2 | 2 | Refused access is logged | Yes | "a refused request is written down with its reason" in `src/core/http.test.ts`. *Fixed in this check* |
| 16.3.3 | 2 | Tries to get around the rules | Yes | The same line for bad input, another website and too many tries: `src/core/http.test.ts`. *Fixed in this check.* Many refused sign-ins open an alert: `src/ops/watching.test.ts` |
| 16.3.4 | 2 | Unexpected errors are logged | Yes | `src/ops/errors.ts`, `src/core/http.test.ts` |
| 16.4.1 | 2 | No false lines | Yes | Fields must fit a pattern, and JSON writes them: `src/core/log.ts` |
| 16.4.2 | 2 | Logs can't be changed | Yes | The database refuses it for the activity log: `src/core/core.test.ts`. App logs are in your Cloudflare account |
| 16.4.3 | 2 | Logs kept somewhere else | Yes | App lines go to Cloudflare's log service, which the Worker can't reach: `wrangler.jsonc` |
| 16.5.1 | 2 | Errors tell nothing | Yes | A code and a reference: `src/core/http.test.ts` |
| 16.5.2 | 2 | When something outside fails | Yes | Syncs try again, and Ask answers without AI: `src/sync/sync.test.ts`, `src/ask/ask.test.ts` |
| 16.5.3 | 2 | Failing means refusing | Yes | "if the audit row can't be saved, nobody is signed in" in `src/core/auth/sign-in.test.ts`. No rule means no access: `src/core/http.test.ts` |

## 17. Audio and video

| No. | Level | Topic | Answer | Proof or reason |
| --- | --- | --- | --- | --- |
| 17.1.1 | 2 | TURN servers | Not needed | Because there is no audio or video connection |
| 17.2.1 | 2 | Keys for media | Not needed | Because there is no audio or video connection |
| 17.2.2 | 2 | Ciphers for media | Not needed | Because there is no audio or video connection |
| 17.2.3 | 2 | False media | Not needed | Because there is no audio or video connection |
| 17.2.4 | 2 | Broken media | Not needed | Because there is no audio or video connection |
| 17.3.1 | 2 | Floods of signals | Not needed | Because there is no audio or video connection |
| 17.3.2 | 2 | Broken signals | Not needed | Because there is no audio or video connection |
