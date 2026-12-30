// The frame around every signed-in page: menu, sample label, alerts, messages.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { call } from "./api.ts";
import { roleName } from "./choices.ts";
import { Button, ErrorNote, Mark, markArrived } from "./parts.tsx";
import { Said, useSignedIn, type Session } from "./session.tsx";
import { useAction, useLoad } from "./use.ts";

export function Shell({ children }: { children: ReactNode }) {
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
    <li key={module.name}><NavLink end to={module === shown[0] ? "/" : `/m/${module.name}`}>{module.title}{module.menu.note && <span className="nav-note">{module.menu.note}</span>}</NavLink>{within(module.name) && <Pages module={module} />}</li>
  ));
  const within = (name: string) => pathname === `/m/${name}` || pathname.startsWith(`/m/${name}/`) || (pathname === "/" && shown[0]?.name === name);
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to the page</a>
      <header className="side" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
        <div className="side-top">
          <Link to="/" className="brand" aria-label="Groundroot, first page"><Mark />Groundroot</Link>
          <button type="button" className="button plain menu-button" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
        </div>
        <div id="menu" className={open ? "menu open" : "menu"}>
          <div className="trunk">
            <p className="workspace">{workspace.name}</p>
            <nav aria-label="Pages"><ul>{links("main")}</ul></nav>
            {shown.some((module) => module.menu.group === "work") && (
              <nav aria-label="Do the work">
                <p className="nav-title">Do the work</p>
                <ul>{links("work")}</ul>
              </nav>
            )}
            <nav aria-label="Set up">
              <p className="nav-title">Set up</p>
              <ul>
                {links("setup")}
                {isOwner && <li><NavLink to="/people">People</NavLink></li>}
                <li><NavLink to="/settings">Settings</NavLink></li>
                {isOwner && <li><NavLink to="/activity">Activity log</NavLink></li>}
                {isOwner && <li><NavLink to="/health">Health</NavLink></li>}
              </ul>
            </nav>
          </div>
          <Me name={person.name} role={roleName(person.role)} />
        </div>
      </header>
      <div className="content">
        {sampleLoaded && (
          <aside className="sample" aria-label="Sample data"><strong>Sample data</strong> <span>{sampleMixed ? "Some numbers are your own now. The ones marked “Sample” are from Quillmere Shifts, a made-up company." : "You're looking at Quillmere Shifts, a made-up company."}{" "}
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

function Me({ name, role }: { name: string; role: string }) {
  const { refresh } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <div className="me">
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
      <p><strong>{first.what}</strong> {first.next}</p>
      <Link to="/health">{others.length > 0 ? `See this and ${others.length} more` : "See details"}</Link>
    </aside>
  );
}
