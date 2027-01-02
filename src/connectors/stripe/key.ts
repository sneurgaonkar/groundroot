// What an owner pastes for Stripe: a restricted key. The secret key of the
// whole account could move money, so it is turned away before it is saved.
// https://docs.stripe.com/keys/restricted-api-keys
import { AppError } from "../../core/errors.ts";

const RESTRICTED = /^rk_(?:live|test)_[A-Za-z0-9]{10,240}$/;

export function tidyStripeKey(pasted: string): string {
  const key = pasted.trim();
  if (/^sk_/i.test(key)) throw new AppError("stripe_full_key");
  if (!RESTRICTED.test(key)) throw new AppError("stripe_key_form");
  return key;
}

/** Checked once more right before use, so that no other kind of key can ever leave. */
export function readStripeKey(key: string | undefined): string {
  if (!RESTRICTED.test(key ?? "")) throw new AppError("tool_signed_out");
  return key!;
}
