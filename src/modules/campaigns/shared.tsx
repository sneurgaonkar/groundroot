import { createContext, use, useState, type ReactNode } from "react";
import { Button } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

/** What every part of the page shares: the newest answer, and how to say that something was done. */
export type Page = { body: Body; done: (message: string) => Promise<void>; reread: () => Promise<void> };
export const PageContext = createContext<Page | null>(null);
export function usePage(): Page {
  const page = use(PageContext);
  if (!page) throw new Error("usePage needs the Campaigns page above it");
  return page;
}

export function Copy({ text, about }: { text: string; about: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      setSaid("Your browser didn't allow copying. Select the link and copy it."); // Some browsers ask first, and people may say no.
    }
  };
  return <><Button label={`Copy: ${about}`} onClick={() => void copy()}>Copy</Button><span role="status">{said}</span></>;
}

/** Lists hold people outside the team, so only those who work with them see them. */
export const NotForReaders = () => <p className="muted">This page names people, so only owners and editors can open it. Ask one of them if you need something from it.</p>;

export const Notes = ({ notes }: { notes: ReactNode[] }) => (notes.length === 0 ? null : <ul className="notes">{notes.map((note, i) => <li key={i}>{note}</li>)}</ul>);
