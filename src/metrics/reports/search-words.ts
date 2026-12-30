// How a page and a search are written in a report and in its links.
/** Only the part of the address after the domain, as people know it. */
export const shortPage = (address: string): string => (URL.canParse(address) ? new URL(address).pathname : address);
/** "page search", with either one left out. An address never has a space, so the first one parts them. */
export const searchPart = ({ page, query }: { page: string; query: string }): string => `${page} ${query}`;
export const readPart = (part: string): { page: string; query: string } | null => {
  const at = part.indexOf(" ");
  return at < 0 ? null : { page: part.slice(0, at), query: part.slice(at + 1) };
};
export const isoOf = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());
