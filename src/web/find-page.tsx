// The search box in the menu. It looks through the pages this person can open,
// which the server already picked, so nothing typed here leaves the browser.
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { findPages } from "../core/find-pages.ts";
import { Icon } from "./icons.tsx";
import { usePages } from "./session.tsx";

/** What it finds takes the place of the menu, given as `children`, until the box is empty again. */
export function FindPage({ onGone, children }: { /** Someone picked a page. */ onGone: () => void; children: ReactNode }) {
  const pages = usePages();
  const [text, setText] = useState("");
  const go = useNavigate();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const found = findPages(pages, text);
  const searching = text.trim() !== "";
  const leave = () => { setText(""); onGone(); };

  /** Up and down walk through the box and the pages below it. Tab works too. */
  function onKeyDown(event: KeyboardEvent) {
    if (!searching || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation(); // the first one empties the box, the next one closes the menu on a phone
      setText("");
      box.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const stops = [box.current!, ...(list.current?.querySelectorAll("a") ?? [])];
      const next = stops.indexOf(document.activeElement as HTMLInputElement) + (event.key === "ArrowDown" ? 1 : -1);
      event.preventDefault();
      stops[Math.min(Math.max(next, 0), stops.length - 1)]!.focus();
    }
  }
  return (
    <div onKeyDown={onKeyDown}>
      <form className="find" role="search" aria-label="Pages" onSubmit={(event) => { event.preventDefault(); if (found[0]) { leave(); void go(found[0].to); } }}>
        <label className="hidden" htmlFor={id}>Find a page</label>
        <Icon name="search" size={16} />
        <input ref={box} id={id} type="search" name="page" placeholder="Find a page" maxLength={100} autoComplete="off" value={text} aria-describedby={`${id}-said`} onChange={(event) => setText(event.target.value)} />
        <span id={`${id}-said`} role="status" className="hidden">{!searching ? "" : found.length === 0 ? "No page found" : `${found.length} ${found.length === 1 ? "page" : "pages"} found. Press Enter for ${found[0]!.title}.`}</span>
      </form>
      {!searching ? children : found.length === 0 ? <p className="found-none">No page for that. Try another word, or fewer.</p> : (
        <ul ref={list} className="found" aria-label="Pages found">
          {found.map((page) => <li key={page.to}><Link to={page.to} onClick={leave}>{page.title}<span className="nav-note">{page.section}. {page.description}</span></Link></li>)}
        </ul>
      )}
    </div>
  );
}
