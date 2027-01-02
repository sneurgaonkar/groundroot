# Security check

We measured Groundroot against level 2 of [OWASP ASVS](https://asvs.owasp.org/), a public list of what a secure web app should do. Level 2 includes level 1.

- **List:** version 5.0.0. **Date:** December 30, 2026. **App:** 0.0.1, not released yet.
- **How:** an AI agent that didn't write the app read the code for each point, ran the tests and wrote new ones. A document alone never counted as proof that the app does something.
- **Every answer** with its proof is in [the whole list](security-check-list.md). The rules we measured against are in [Security rules](security-rules.md).

## The result

**181 of 253 points are met, 20 are open and 52 aren't needed.** Of the 70 points of level 1, 5 are open. So Groundroot doesn't meet level 2 yet, and not all of level 1.

| Chapter | Points | Yes | No | Not needed | Open points |
| --- | --- | --- | --- | --- | --- |
| 1. Text and code injection | 27 | 14 | 0 | 13 | |
| 2. Input and business rules | 11 | 10 | 1 | 0 | 2.4.1 |
| 3. In the browser | 19 | 17 | 1 | 1 | 3.4.1 |
| 4. API | 10 | 3 | 1 | 6 | 4.2.1 |
| 5. Files | 9 | 8 | 0 | 1 | |
| 6. Signing in | 35 | 24 | 6 | 5 | 6.1.1, 6.2.4, 6.2.12, 6.3.3, 6.5.2, 6.5.5 |
| 7. Sessions | 18 | 15 | 1 | 2 | 7.5.2 |
| 8. Who may do what | 7 | 6 | 0 | 1 | |
| 9. Signed values | 7 | 7 | 0 | 0 | |
| 10. OAuth and OpenID | 29 | 16 | 0 | 13 | |
| 11. Encryption | 14 | 9 | 5 | 0 | 11.1.1, 11.2.2, 11.2.3, 11.4.2, 11.4.4 |
| 12. Secure connections | 9 | 5 | 1 | 3 | 12.1.2 |
| 13. Setup and secrets | 13 | 11 | 2 | 0 | 13.2.4, 13.2.5 |
| 14. Protecting data | 9 | 9 | 0 | 0 | |
| 15. Code and packages | 13 | 11 | 2 | 0 | 15.1.1, 15.2.1 |
| 16. Logs and errors | 16 | 16 | 0 | 0 | |
| 17. Audio and video | 7 | 0 | 0 | 7 | |
| **Total** | **253** | **181** | **20** | **52** | |

Most of what isn't needed is about things the app doesn't have: calls, WebSockets, and signing in with other apps. The points about signing in an assistant (10.3 to 10.7) were answered when that was built, by who built it, and not yet by someone else.

## Fixed in this check

| What | What someone could have done |
| --- | --- |
| 6.2.3: an owner could make a reset link for themselves | Whoever found an owner's open screen could set a new password without knowing the old one |
| 7.2.4: a new password, or a change to two-step sign-in, left this browser's session value as it was | Whoever had copied the cookie stayed in |
| 7.4.5: an owner couldn't end someone else's sessions without removing them | A thief with a colleague's laptop had up to a day |
| 7.5.2, in part: nobody could see where they are signed in, or end one session | A strange session stayed unnoticed |
| 6.1.2 and 6.2.11: passwords such as the company's name and a year were fine | Guess them within ten tries |
| 4.1.2: the API answered plain http by sending the caller on to https | A badly set up program kept sending its secrets in the open, and nobody noticed |
| 12.1.1: outdated TLS was up to Cloudflare's settings | Weaken an old browser's connection |
| 14.3.1: a second tab kept showing data after signing out | Read what was left on the screen |
| 16.3.2 and 16.3.3: a refused request left no reason in the logs | Try doors for a long time without a trace |

## Still open

| Point | What someone could do | How serious |
| --- | --- | --- |
| 6.3.3: readers can use a password alone | With a leaked password of a reader, read the numbers and approved facts, and calls if an owner opened them to readers. They can change nothing | Medium |
| 6.2.4 and 6.2.12: no list of common or leaked passwords | Try a password that leaked elsewhere. Owners still need a code | Medium |
| 6.1.1: ten wrong passwords lock an account for up to 15 minutes | Keep someone whose email they know from signing in, for as long as they go on | Medium |
| 11.1.1 and 11.2.2: the main key and its method can't be replaced | After a leak of the key, open old backups and saved keys for good | Medium |
| 11.4.2: password hashes take less work than current advice | With a stolen database, guess weak passwords faster | Medium |
| 11.4.4: the main key takes less work than current advice | Matters only if the secret is short and easy to guess | Low |
| 11.2.3: Google's service account keys are RSA with 2,048 bits | Nothing known today. Google makes these keys, and one can be replaced at any time | Low |
| 6.5.2: backup codes are encrypted, not hashed | With the database and the main key, read them. The phone's key is then readable too | Low |
| 6.5.5: a code from the phone is taken for about 90 seconds | Use one that they saw, if its owner didn't use it yet | Low |
| 2.4.1: no limit on how fast a signed-in person reads pages | Copy all they may see quickly, or slow the app down | Low |
| 3.4.1: "always https" doesn't cover subdomains | Matters only with your own domain | Low |
| 7.5.2: "Sign out everywhere" doesn't ask for the password | Annoy someone from their own open screen. On purpose: it must work for someone who forgot it | Low |
| 13.2.4 and 13.2.5: reading a website may go to any public address | An editor can make the app open a page. It sends nothing secret | Low |
| 15.1.1 and 15.2.1: no promised time to fix a bad package | Nobody can say if we are late | Low |
| 4.2.1 and 12.1.2: how Cloudflare reads requests and picks ciphers | Not known to be wrong. We can't prove it from here | Not proven |

## For the owner to decide

**Decided after the check:** editors need two-step sign-in too, as owners already did. That closed the only gap we called high.

Each of the others changes a security rule, the database, or a promise. None was made, and they wait until after the first pilot.

| Decision | For | Against |
| --- | --- | --- |
| A list of leaked passwords | A file of the 3,000 to 10,000 most used ones in the app costs little and sends nothing out. A check with an outside service knows far more | The file needs a free license. The service is one more outside contact, though it only gets a part of a fingerprint |
| No more lock-outs by strangers: a browser that signed in before gets its own ten tries | A stranger's guesses no longer block the real person | One more cookie, and more guesses in total |
| Stronger password hashes | About three times the work for a thief | More computing time at each sign-in, and the hash needs a new form. It takes two releases, so that the version before can still read it |
| A way to change `ENCRYPTION_SECRET` | A leak can be repaired | A job that encrypts everything again while the app runs, and a version number on each saved value. Old backups still need the old secret |
| Backup codes as hashes | Nobody can read them, not even with the key | We would check them ourselves in place of Better Auth |
| Codes from the phone for 30 seconds only | Less time to use a stolen one | Phones whose clock is a little off are refused |
| A limit on reading, with Cloudflare's own limiter | Slows down copying | A new setting in every install. It counts for each location, not exactly |
| "Always https" for subdomains | Fully meets 3.4.1 | Breaks other sites on your domain that still use http |
| Time frames for fixing packages, such as 7 days for critical and 30 for high | People can rely on it | One person has to keep the promise |

Two more thoughts beyond level 2: an owner's open screen can still invite another owner, or turn off another owner's two-step sign-in, without a password. And the export of everything doesn't ask for it. Asking again there would be cheap.

## What a check by ourselves can't show

- **It isn't an outside test.** Someone who attacks the running app finds things that reading doesn't. That test is still planned before the public release.
- **Nothing ran on a live install.** We looked at the code and at a copy on one computer. What Cloudflare does in front of the app, such as its TLS settings, ciphers, how it reads requests, how it encrypts disks and how long it keeps logs, is taken on trust.
- **Connections changed after the check.** Groundroot now asks HubSpot, Google and Slack directly. That change updated its points in the list, which opened 11.2.3, and it has its own tests. Nobody else has checked it yet.
- **Packages:** we didn't look inside them. A scan for known problems runs on every pull request, and it wasn't run in this check.
- **"Yes" means on that day.** A new route, source or package needs a new look at its points.
