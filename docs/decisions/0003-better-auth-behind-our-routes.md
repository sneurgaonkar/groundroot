# 3. Better Auth, behind our own routes

**Decided:** December 2026. **Costly to undo:** yes, it holds the accounts.

The library Better Auth keeps accounts, passwords and sessions. Its own web addresses are not open. Our routes call it from the inside.

**Why a library.** Hand-written sign-in code is where small projects get hurt.

**Why not its own addresses.** They include things we don't want, such as open sign-up. Ours go through the same checks as every other route: who may use it, limits on tries, plain error messages and the audit log. A new version of the library can't quietly open a new door.
