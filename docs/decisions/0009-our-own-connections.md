# 9. We connect to each tool ourselves

**Decided:** December 2026. **Costly to undo:** no. **Replaces:** [decision 2](0002-one-connection-platform.md).

No connection platform and no package stands between Groundroot and a tool. HubSpot takes a service key, Google Analytics and Search Console take the key of a Google service account, and Slack takes a webhook address. A CSV file stays the second way in for every tool but Slack.

**Why.** A platform would hold the sign-ins of everyone who installs Groundroot, see all their data on its way, and ask for the right to edit where we only read. It is one more account to open and one more company that can change its price or close. All four tools offer a key that a person can make in minutes, and each of those can be limited to what we need.

**What it costs.**

- No "Sign in with" button. A button needs an app that is registered with Google and HubSpot, and Google reviews it. A program that each company installs for itself can't share one.
- More steps for Google: about 15 minutes, once. Newer organizations block such keys until an admin allows it, and Google sometimes refuses to let a new service account in. [Connect your tools](../connect.md) says what to do. The file is the way out.
- Calendars belong to people, so each person shares their own. Google Ads needed a developer token when this was decided. Google has dropped that, so it takes the same service account now, after an owner has asked Google for access for their own project.
- Meta Ads has no key that a normal owner can use. [Why](../connect-files.md#why-meta-ads-has-no-key).

**How it works.**

- Every request leaves through `src/connectors/send.ts`, which checks it against one short list in `src/connectors/allowed.ts`: which tool, which method, which address. Nothing a person pastes can add an address. Redirects are never followed.
- Of Google's key file we keep three values. The addresses in it are ignored. We sign the request for a token with the browser's own encryption functions, which Workers have too. A token opens reading only and is never saved.
- One Google key may serve both tools. It is saved for each of them apart, so disconnecting one doesn't touch the other.
- A new key is tried before it is saved, and the old one works until then.

**Installs that used the platform.** Their tools show as "needs attention" and are connected again with a key. The data, the picked website and the matched columns stay. The scheduler deletes the platform's old key. It can repeat that safely, and the version before still runs on what is left.

**One old word stays.** The `sources` table still allows the platform's name as a way in, because changing that would change the shape of the database. Only two lines of code know it, and CI checks that.
