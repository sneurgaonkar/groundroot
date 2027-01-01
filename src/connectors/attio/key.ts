import { AppError } from "../../core/errors.ts";

/** Attio says nothing about the form of a token, so this only catches what surely isn't one. */
export function tidyAttioKey(pasted: string): string {
  const key = pasted.trim();
  if (!/^[\x21-\x7e]{20,500}$/.test(key) || key.includes("://")) throw new AppError("attio_key_form");
  return key;
}
