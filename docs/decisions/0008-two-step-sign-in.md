# 8. Two-step sign-in, part library and part ours

**Decided:** December 2026. **Costly to undo:** no for the code. Yes for people: each one would have to set up their phone again.

After the password comes a six-digit code from an authenticator app, or a backup code that works once. Everyone may turn it on. Owners and editors must.

**Why editors too.** The check against ASVS found that a leaked editor password opened calls, customer quotes and the brain, and let someone change them. Readers may choose, because they change nothing and see quotes only when an owner allows it. The cost: an owner has to help an editor who lost both the phone and the backup codes.

**Where they are stopped.** In the one place that checks every route, `src/core/http.ts`. It refuses an owner or editor without two-step sign-in everything, except a short list: set it up, change the password, sign out. A new route is refused until someone adds it to that list on purpose.

**What the library does.** Better Auth's own two-step part, behind our routes as in [decision 3](0003-better-auth-behind-our-routes.md). It holds the sign-in after the password without making a session, keeps that state for 10 minutes and one use, encrypts the key and the backup codes, uses up a backup code safely, and starts the session.

**What we do ourselves, because the library didn't do it as we need:**

- Checking a code from the app. The library takes the same code twice within its half minutes. Ours is remembered until it runs out.
- Turning it on and off, and moving to a new phone. The library leaves other sessions open, can't write the activity log in the same step, and has no way to a new phone without turning it off first.
- New backup codes. The library asks only for the password. We ask for a code too.
- Limits on wrong codes. The library locks the account. We count wrong codes in our own table, only after the right password, and a new password clears the count.

"Trust this device" isn't offered. It would leave a second kind of session that nobody sees.

**The QR code** is drawn by `src/web/qr.ts`, about 170 lines, instead of a new package in the sign-in screens. Its tests compare it, square by square, with what another program draws. The key is there as text and as a link too.

**An only owner who lost phone and codes** has no way back inside the app. [The runbook](../runbook.md#i-lost-my-phone) has four lines to run in their own Cloudflare account, and a test runs those same lines. Whoever can do that could already change anything in the database, so it opens no new door.

**If `ENCRYPTION_SECRET` changes,** nobody with two-step sign-in gets in until the old value is back. Letting them in with the password alone would make changing a setting a way around it.
