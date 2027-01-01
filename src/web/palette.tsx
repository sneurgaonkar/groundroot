// One box for everything, on every page: what this page can do, what other
// pages can do, every page, and a question for Ask. It opens with Command or
// Control and K. Nothing typed here leaves the browser, except a question that
// someone sends to Ask.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { GUIDE } from "./guide.ts";
import { findPages } from "../core/find-pages.ts";
import { actionsFor, type Page } from "../core/page-list.ts";
import { Icon, iconFor, type IconName } from "./icons.tsx";
import { useSignedIn, usePages } from "./session.tsx";

/** One thing to pick. It is found by the same words as a page. */
type Pick = Page & { key: string; icon: IconName; run: () => void; /** It only leads somewhere. */ link?: boolean };
export type PaletteProps = {
  onClose: () => void;
  /** Left out when this person has no Ask. */
  ask?: ((question: string) => void) | undefined;
  dark: boolean; setDark: (dark: boolean) => void; signOut: () => void;
  /** Goes to a page and presses the button with this name. */
  press: (to: string, name: string | null) => void;
};

const MOST = 6;
/** Before anything is typed. The menu already lists every page, so this doesn't. */
const AT_FIRST = 4;
/** What a screen reader calls it, which also says which row it belongs to. */
export const nameOf = (element: Element): string => (element.getAttribute("aria-label") ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
export const pressable = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("#main :is(button, a[href], summary)")]
  .filter((element) => element.checkVisibility() && element.getAttribute("aria-disabled") !== "true" && !(element as HTMLButtonElement).disabled && nameOf(element) !== "")
  // What does something comes before what leads somewhere.
  .sort((a, b) => Number(isLink(a)) - Number(isLink(b)));
export const isLink = (element: Element) => element.matches("a:not(.button)");

const plain = { description: "", reads: [] as string[] };
/** The last pages that were opened, for as long as this tab is open. */
const seen: string[] = [];
export function remember(path: string): void {
  const at = seen.indexOf(path);
  if (at >= 0) seen.splice(at, 1);
  seen.unshift(path);
  seen.length = Math.min(seen.length, MOST);
}

export function Palette({ onClose, ask, dark, setDark, signOut, press }: PaletteProps) {
  const { modules, person } = useSignedIn();
  const pages = usePages();
  const go = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);

  // Read once, when the box opens: the page behind it can't change meanwhile.
  const [here] = useState(() => {
    const names = new Set<string>();
    return pressable().flatMap((element): Pick[] => {
      const title = nameOf(element);
      if (names.has(title)) return [];
      names.add(title);
      return [{ ...plain, key: `here ${title}`, to: "", title, section: "On this page", icon: "press", link: isLink(element), run: () => { element.focus(); element.click(); } }];
    });
  });
  // Before it leaves the page, or the focus would not go back to where it was.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const groups = useMemo(() => {
    const wanted = text.trim();
    const there = new Set(here.map((one) => one.title));
    const does: Pick[] = [
      ...actionsFor(person.role, modules).filter((one) => !there.has(one.press ?? "")).map((one): Pick => ({ ...one, key: `do ${one.to} ${one.title}`, icon: "press", run: () => press(one.to, one.press) })),
      ...(ask ? [{ ...plain, key: "ask", to: "", title: "Ask AI", section: "Do something", description: "Open a chat beside this page.", icon: "ask" as const, run: () => ask("") }] : []),
      { ...plain, key: "dark", to: "", title: dark ? "Turn on light mode" : "Turn on dark mode", section: "Do something", description: "Theme, appearance and colors.", icon: dark ? "sun" : "moon", run: () => setDark(!dark) },
      { ...plain, key: "out", to: "", title: "Sign out", section: "Do something", description: "Log out on this device.", icon: "leave", run: signOut },
    ];
    const toPage = (page: Page): Pick => ({ ...page, key: `to ${page.to}`, icon: iconFor(page.to.split("/")[1] === "m" ? page.to.split("/")[2]! : page.to), run: () => void go(page.to) });
    if (wanted === "") {
      // Asking, and then the first thing to do on each page where people make something.
      const makes = modules.filter((module) => module.menu.group === "work").map((module) => does.find((one) => one.to.startsWith(`/m/${module.name}`)));
      const firstOnes = [...new Set([does.find((one) => one.key === "ask"), ...makes, ...does])].filter((one) => one !== undefined);
      const last = seen.slice(1).flatMap((path) => pages.filter((page) => page.to === path));
      return [
        { title: "On this page", items: here.filter((one) => !one.link && !/^(Show|Hide) /.test(one.title)).slice(0, AT_FIRST) },
        { title: "Where you were", items: last.slice(0, AT_FIRST).map(toPage) },
        { title: "Do something", items: firstOnes.slice(0, AT_FIRST) },
      ];
    }
    const find = (items: Pick[], most = MOST) => findPages(items, wanted, { most });
    const found = [
      { title: "On this page", items: find(here) },
      { title: "Do something", items: find(does) },
      { title: "Go to", items: find(pages.map(toPage)) },
      { title: "Help", items: find(GUIDE.map(({ name, title, words }): Pick => ({ ...plain, key: `help ${name}`, to: `/help/${name}`, title, section: "Help guide how", description: words, icon: "help", run: () => void go(`/help/${name}`) })), 3) },
    ];
    const accounts = pages.find((page) => page.to === "/m/accounts");
    const further: Pick[] = [
      ...(ask ? [{ ...plain, key: "question", to: "", title: `Ask: “${wanted}”`, section: "", icon: "ask" as const, run: () => ask(wanted) }] : []),
      ...(accounts ? [{ ...plain, key: "company", to: "", title: `Find a company: “${wanted}”`, section: "", icon: "accounts" as const, run: () => void go(`/m/accounts?${new URLSearchParams({ search: wanted })}`) }] : []),
    ];
    const more = { title: ask ? "Ask or look further" : "Look further", items: further };
    // A question goes to Ask first. For anything else, Ask is what is left.
    return /\?$|^(who|what|why|how|when|which|where)\s.+\s/i.test(wanted) ? [more, ...found] : [...found, more];
  }, [text, here, pages, modules, person.role, ask, dark, setDark, signOut, press, go]);

  const shown = groups.map((group, i) => ({ ...group, from: groups.slice(0, i).reduce((sum, one) => sum + one.items.length, 0) })).filter((group) => group.items.length > 0);
  const all = shown.flatMap((group) => group.items);
  const now = Math.min(at, all.length - 1);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [now, text]);

  /** The box closes first, so that a dialog opened by the button can give focus back to it. */
  const choose = (item: Pick | undefined) => { if (!item) return; dialog.current!.close(); onClose(); requestAnimationFrame(item.run); };
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && all.length > 0) { event.preventDefault(); setAt((now + step + all.length) % all.length); }
    else if (event.key === "Enter") { event.preventDefault(); choose(all[now]); }
  }
  return (
    <dialog
      ref={dialog} className="palette" aria-label="Search and do"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      // A click beside the box closes it. Its content covers all of the dialog itself.
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}
    >
      <div className="palette-in" onKeyDown={onKeyDown}>
        <div className="palette-box">
          <Icon name="search" />
          <input
            type="text" role="combobox" aria-label="Search pages and actions, or ask a question" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={all.length > 0 ? `${id}-${now}` : undefined} autoComplete="off" spellCheck={false} maxLength={500}
            placeholder={ask ? "Search, do something or ask…" : "Search or do something…"} value={text} onChange={(event) => { setText(event.target.value); setAt(0); }}
          />
          <button type="button" className="button quiet" onClick={onClose}>Close</button>
        </div>
        <p role="status" className="hidden">{text.trim() === "" ? "" : all.length === 0 ? "Nothing found" : `${all.length} found. Press Enter for ${all[0]!.title}.`}</p>
        <div ref={list} id={`${id}-list`} role="listbox" aria-label="What you can pick" className="palette-list">
          {shown.map((group) => (
            <div key={group.title} role="group" aria-labelledby={`${id}-g${group.from}`}>
              <p id={`${id}-g${group.from}`} className="nav-title">{group.title}</p>
              {group.items.map((item, i) => (
                <div key={item.key} id={`${id}-${group.from + i}`} role="option" aria-selected={group.from + i === now} onMouseMove={() => setAt(group.from + i)} onClick={() => choose(item)}>
                  <Icon name={item.icon} size={16} /><span>{item.title}</span>{item.key.startsWith("do ") && <span className="muted">{pages.find((page) => page.to === item.to.split(/[?#]/)[0])?.title}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
        {all.length === 0 && <p className="palette-none">Nothing for that. Try another word, or fewer.</p>}
      </div>
    </dialog>
  );
}
