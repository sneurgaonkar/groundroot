// The frame around every signed-in page: menu, sample label, alerts, messages.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { fixedFor, GROUPS } from "../core/page-list.ts";
import { call } from "./api.ts";
import { roleName } from "./choices.ts";
import { FindPage } from "./find-page.tsx";
import { Icon, iconFor } from "./icons.tsx";
import { Button, ErrorNote, Mark, markArrived } from "./parts.tsx";
import { useDark } from "./theme.ts";
import { Said, useSignedIn, type Session } from "./session.tsx";
import { useAction, useLoad } from "./use.ts";

export default function Shell({ children }: { children: ReactNode }) {
  const { person, workspace, modules, sampleLoaded, sampleMixed, isOwner, say } = useSignedIn();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const came = useRef(pathname);
  // Runs before the new page looks at it, because layout effects come first.
  useLayoutEffect(() => {
    if (came.current !== pathname) markArrived();
  }, [pathname]);
  useEffect(() => {
    // A message belongs to the page where it happened.
    if (came.current !== pathname) say("");
    came.current = pathname;
    setOpen(false);
  }, [pathname, say]);

  const shown = modules.filter((module) => module.enabled && module.roles.includes(person.role));
  // Each module says itself where it belongs. The first one is the first page.
  const links = (group: (typeof shown)[number]["menu"]["group"]) => shown.filter((module) => module.menu.group === group).map((module) => (
    <li key={module.name}><NavLink end to={module === shown[0] ? "/" : `/m/${module.name}`} title={module.menu.note ?? undefined}><Icon name={iconFor(module.name)} size={16} />{module.title}</NavLink>{within(module.name) && <Pages module={module} />}</li>
  ));
  const within = (name: string) => pathname === `/m/${name}` || pathname.startsWith(`/m/${name}/`) || (pathname === "/" && shown[0]?.name === name);
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to the page</a>
      <header className="side" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
        <div className="side-top">
          <Link to="/" className="brand" aria-label="Groundroot, first page"><Mark />Groundroot</Link>
          <button type="button" className="button plain menu-button" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}><Icon name={open ? "close" : "menu"} />{open ? "Close" : "Menu"}</button>
        </div>
        <div id="menu" className={open ? "menu open" : "menu"}>
          <div className="nav">
            <p className="workspace">{workspace.name}</p>
            <FindPage onGone={() => setOpen(false)}>
              <nav aria-label={GROUPS.main}><ul>{links("main")}</ul></nav>
              {shown.some((module) => module.menu.group === "work") && (
                <nav aria-label={GROUPS.work}>
                  <p className="nav-title">{GROUPS.work}</p>
                  <ul>{links("work")}</ul>
                </nav>
              )}
              <nav aria-label={GROUPS.setup}>
                <p className="nav-title">{GROUPS.setup}</p>
                <ul>
                  {links("setup")}
                  {fixedFor(person.role).filter((page) => page.menu !== false).map((page) => <li key={page.to}><NavLink to={page.to}><Icon name={iconFor(page.to)} size={16} />{page.title}</NavLink></li>)}
                </ul>
              </nav>
            </FindPage>
          </div>
          <Theme />
          <Me name={person.name} role={roleName(person.role)} />
        </div>
      </header>
      <div className="content">
        {sampleLoaded && (
          <aside className="sample" aria-label="Sample data"><strong className="tag warn">Sample data</strong> <span>{sampleMixed ? "Some numbers are your own now. The ones marked “Sample” are from Quillmere Shifts, a made-up company." : "You're looking at Quillmere Shifts, a made-up company."}{" "}
            {isOwner && <Link to="/settings#sample">{sampleMixed ? "Remove the sample" : "Remove it"}</Link>}</span></aside>
        )}
        {isOwner && <Alerts at={pathname} />}
        <main id="main" tabIndex={-1} className="page">
          <Said />
          {children}
        </main>
      </div>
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

function Theme() {
  const [dark, setDark] = useDark();
  return <div className="theme"><button type="button" role="switch" aria-checked={dark} className="switch" onClick={() => setDark(!dark)}>Dark mode<span className="knob" aria-hidden="true" /></button></div>;
}

const initials = (name: string): string => name.trim().split(/\s+/).filter((_, i, all) => i === 0 || i === all.length - 1).map((word) => [...word][0]?.toUpperCase() ?? "").join("");

function Me({ name, role }: { name: string; role: string }) {
  const { refresh } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <div className="me">
      <span className="face" aria-hidden="true">{initials(name)}</span>
      <p><strong>{name}</strong><span className="muted">{role}</span></p>
      <Button kind="quiet" busy={busy} busyLabel="Signing out…" onClick={() => void run(async () => { await call("signOut"); await refresh(); })}>Sign out</Button>
      {failure && <ErrorNote failure={failure} />}
    </div>
  );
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
