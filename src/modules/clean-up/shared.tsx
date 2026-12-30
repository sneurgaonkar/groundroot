import { createContext, use, type ReactNode } from "react";
import type { Shown } from "../../cleanup/shapes.ts";
import type { Body } from "./output.ts";

/** `refresh` never throws. The page says so when it is out of date. */
export type CleanUp = { body: Body; refresh: () => Promise<void> };
export const CleanUpContext = createContext<CleanUp | null>(null);
export const useCleanUp = (): CleanUp => use(CleanUpContext)!;

/** The record's name, as a link to it in HubSpot where we know the address. */
export function RecordName({ record }: { record: Shown["records"][number] }): ReactNode {
  return record.link ? <a href={record.link} target="_blank" rel="noreferrer" aria-label={`${record.name}, opens in HubSpot`}>{record.name}</a> : record.name;
}
