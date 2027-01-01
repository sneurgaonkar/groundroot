// In some CRMs each company makes its own fields. This finds one by what people
// usually call it.
export type Wanted = { /** In small letters, best first. */ names: readonly string[]; types: readonly string[] };
export type Own = { /** The tool's name for it. */ slug: string; title: string; type: string };
const plain = (text: string) => text.toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();

/** For each wanted field the one that fits best, or null. */
export const named = <T extends Own>(wanted: Record<string, Wanted>, all: readonly T[]): Record<string, T | null> => Object.fromEntries(Object.entries(wanted).map(([field, { names, types }]) => {
  const fits = all.filter(({ type }) => types.includes(type));
  const called = (name: string) => fits.find(({ title, slug }) => plain(title) === name || plain(slug) === name);
  const name = names.find(called);
  return [field, (name && called(name)) || null];
}));
