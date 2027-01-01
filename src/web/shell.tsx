// The frame around every signed-in page: the menu, the top bar with Ask and
// your account, the box that opens with Command and K, and messages.
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import type { AskPanelProps } from "../core/module.ts";
import { fixedFor, GROUPS } from "../core/page-list.ts";
import { Account } from "./account.tsx";
import { call } from "./api.ts";
import { startEarly } from "./early.ts";
import { helpFor } from "./guide.ts";
import { Icon, iconFor } from "./icons.tsx";
import { later } from "./later.tsx";
import { nameOf, Palette, pressable, remember } from "./palette.tsx";
import { Button, Mark, markArrived, Skeleton } from "./parts.tsx";
import { firstModule } from "./questions.ts";
import { useDark } from "./theme.ts";
import { Said, useSignedIn, type Session } from "./session.tsx";
import { useAction, useLoad } from "./use.ts";

/** Modules come and go. Without Ask, there is no panel either. */
const [panel] = Object.values(import.meta.glob<{ default: ComponentType<AskPanelProps> }>("../modules/ask/Panel.tsx")).map((load) => later(load));
const ASK = "/m/ask";
const ON_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
/** Beside a page there is only room for a chat on a wide screen. Elsewhere Ask opens as a page. */
const ROOM = "(min-width: 64rem)";
/** Eight seconds. Counted, because the clock of a computer can jump. */
const LOOKS = 80, LOOK_EVERY_MS = 100;

export default function Shell({ start, children }: { /** Fetches the code of the page at an address. */ start: (path: string) => void; children: ReactNode }) {
  const { person, workspace, modules, sampleLoaded, sampleMixed, isOwner, say, refresh } = useSignedIn();
  const { pathname } = useLocation();
  const go = useNavigate();
  const [dark, setDark] = useDark();
  const [finding, setFinding] = useState(false);
  const leaving = useAction();
  const { run: leave } = leaving;
  const signOut = useCallback(() => void leave(async () => { await call("signOut"); await refresh(); }), [leave, refresh]);
  const [open, setOpen] = useState(false);
  const first = firstModule(modules, person.role);
  useEffect(() => startEarly(first, start), [first, start]);
  const came = useRef(pathname);
  // Runs before the new page looks at it, because layout effects come first.
  useLayoutEffect(() => {
    if (came.current !== pathname) markArrived();
  }, [pathname]);
  useEffect(() => {
    // A message belongs to the page where it happened.
    if (came.current !== pathname) say("");
    came.current = pathname;
    remember(pathname);
    setOpen(false);
  }, [pathname, say]);

  // --- Ask, beside the page ---
  const canAsk = panel !== undefined && modules.some((module) => module.name === "ask" && module.enabled && module.roles.includes(person.role));
  /** null until it is opened for the first time. After that it stays, so that a chat is still there when it opens again. */
  const [asking, setAsking] = useState<{ open: boolean; question: string; time: number } | null>(null);
  const askButton = useRef<HTMLButtonElement>(null);
  const ask = useCallback((question: string) => {
    if (pathname === ASK || !matchMedia(ROOM).matches) void go(ASK, { state: { question } });
    else setAsking((old) => ({ open: true, question, time: (old?.time ?? 0) + 1 }));
  }, [go, pathname]);
  const closeAsk = useCallback(() => { setAsking((old) => old && { ...old, open: false }); askButton.current?.focus(); }, []);
  const beside = asking?.open === true && pathname !== ASK;

  // --- Everything by keyboard ---
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      // A dialog with a half-filled form stays as it is.
      if (!document.querySelector("dialog[open]:not(.palette)")) setFinding((old) => !old);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const pressing = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(pressing.current), []);
  const press = useCallback((to: string, name: string | null) => {
    clearInterval(pressing.current);
    void go(to);
    if (name === null) return;
    // The page may still be loading, and its button comes with the data.
    const path = to.split(/[?#]/)[0];
    let arrived = false, looks = 0;
    pressing.current = setInterval(() => {
      const there = location.pathname === path;
      arrived ||= there;
      const button = there ? pressable().find((element) => nameOf(element) === name) : undefined;
      // Someone who went on to another page meanwhile wants something else now.
      const left = arrived && !there;
      if (!button && !left && ++looks < LOOKS) return;
      clearInterval(pressing.current);
      if (button) { button.focus(); button.click(); }
      else if (!left) say(`“${name}” isn't here right now. What you can do is on this page.`);
    }, LOOK_EVERY_MS);
  }, [go, say]);

  const shown = modules.filter((module) => module.enabled && module.roles.includes(person.role));
  // Each module says itself where it belongs. The first one is the first page. Ask has its button on top instead.
  const links = (group: (typeof shown)[number]["menu"]["group"]) => shown.filter((module) => module.menu.group === group && !(module.name === "ask" && canAsk)).map((module) => (
    <li key={module.name}><NavLink end to={module === shown[0] ? "/" : `/m/${module.name}`} title={module.menu.note ?? undefined}><Icon name={iconFor(module.name)} size={16} />{module.title}</NavLink>{within(module.name) && <Pages module={module} />}</li>
  ));
  const [settings, ...inSettings] = fixedFor(person.role);
  const within = (name: string) => pathname === `/m/${name}` || pathname.startsWith(`/m/${name}/`) || (pathname === "/" && shown[0]?.name === name);
  return (
    <div className={beside ? "shell beside" : "shell"}>
      <a className="skip" href="#main">Skip to the page</a>
      <header className="side" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
        <div className="side-top">
          <Link to="/" className="brand" aria-label="Groundroot, first page"><Mark />Groundroot</Link>
          <button type="button" className="button plain menu-button" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}><Icon name={open ? "close" : "menu"} />{open ? "Close" : "Menu"}</button>
        </div>
        <div id="menu" className={open ? "menu open" : "menu"}>
          <div className="nav">
            <p className="workspace">{workspace.name}</p>
            <button type="button" className="search-button" aria-keyshortcuts="Meta+K Control+K" onClick={() => { setOpen(false); setFinding(true); }}><Icon name="search" size={16} />Search or do<kbd aria-hidden="true">{ON_MAC ? "⌘K" : "Ctrl K"}</kbd></button>
              <nav aria-label={GROUPS.main}><ul>{links("main")}</ul></nav>
              {(["customers", "work"] as const).filter((group) => shown.some((module) => module.menu.group === group)).map((group) => (
                <nav key={group} aria-label={GROUPS[group]}>
                  <p className="nav-title">{GROUPS[group]}</p>
                  <ul>{links(group)}</ul>
                </nav>
              ))}
              <nav aria-label={GROUPS.setup}>
                <p className="nav-title">{GROUPS.setup}</p>
                <ul>
                  {links("setup")}
                  <li>
                    <NavLink to="/settings"><Icon name={iconFor("/settings")} size={16} />Settings</NavLink>
                    {[settings, ...inSettings].some((page) => page!.to === pathname) && <div className="nav-pages" role="group" aria-label="Settings">{inSettings.map((page) => <NavLink key={page.to} to={page.to}>{page.title}</NavLink>)}</div>}
                  </li>
                </ul>
              </nav>
          </div>
        </div>
      </header>
      <div className="content">
        <div className="topbar">
          {sampleLoaded && (
            <aside className="sample" aria-label="Sample data"><strong className="tag warn">Sample data</strong> <span>{sampleMixed ? "Some numbers are your own now. The ones marked “Sample” are from Quillmere Shifts, a made-up company." : "You're looking at Quillmere Shifts, a made-up company."}{" "}
              {isOwner && <Link to="/settings#sample">{sampleMixed ? "Remove the sample" : "Remove it"}</Link>}</span></aside>
          )}
          <section className="topbar-does" aria-label="Ask, help and your account">
            {canAsk && pathname !== ASK && <button ref={askButton} type="button" className="button quiet" aria-expanded={beside} onClick={() => (beside ? closeAsk() : ask(""))}><Icon name="ask" size={16} />Ask AI</button>}
            {!pathname.startsWith("/help") && <Link className="button quiet" to={helpFor(pathname)}><Icon name="help" size={16} />Help</Link>}
            <Account dark={dark} setDark={setDark} leaving={leaving} signOut={signOut} />
          </section>
        </div>
        {isOwner && <Alerts at={pathname} />}
        <main id="main" tabIndex={-1} className="page">
          <Said />
          {children}
        </main>
      </div>
      {asking && panel && (
        <aside className="ask-panel" aria-label="Ask AI" hidden={!beside}>
          <Suspense fallback={<Skeleton name="Ask" rows={3} />}><panel.Page question={asking.question} time={asking.time} onClose={closeAsk} onLarge={(chat) => { setAsking((old) => old && { ...old, open: false }); void go(chat ? `${ASK}?${new URLSearchParams({ chat })}` : ASK); }} /></Suspense>
        </aside>
      )}
      {finding && <Palette onClose={() => setFinding(false)} ask={canAsk ? ask : undefined} dark={dark} setDark={setDark} signOut={signOut} press={press} />}
    </div>
  );
}

/** A module's other pages, under their sections. Only for the open module, or the menu would hold every report there is. */
function Pages({ module }: { module: Session["modules"][number] }) {
  return [...new Set(module.pages.map((page) => page.section))].map((section) => (
    <div key={section} className="nav-pages" role="group" aria-label={`${module.title}: ${section}`}>
      <span className="nav-section">{section}</span>
      {module.pages.filter((page) => page.section === section).map((page) => <NavLink key={page.name} to={`/m/${module.name}/${page.name}`}>{page.title}</NavLink>)}
    </div>
  ));
}

/** Problems an owner should know about, on every page until they are fixed. */
function Alerts({ at }: { at: string }) {
  const { data, failure, busy, reload } = useLoad("alerts", {}, at);
  const [first, ...others] = data?.alerts ?? [];
  if (failure && at !== "/health") {
    return <aside className="banner" aria-label="Problems"><p><strong>We couldn't check for problems.</strong> {failure.next}</p><Button onClick={() => void reload()} busy={busy} busyLabel="Checking…">Check again</Button></aside>;
  }
  if (!first || at === "/health") return null; // The Health page lists them all.
  return (
    <aside className="banner" aria-label="Problems">
      <Icon name="bad" />
      <p><strong>{first.what}</strong> {first.next}</p>
      <Link to="/health">{others.length > 0 ? `See this and ${others.length} more` : "See details"}</Link>
    </aside>
  );
}
