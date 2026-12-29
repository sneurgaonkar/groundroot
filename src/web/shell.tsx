// The frame around every signed-in page: menu, sample label, alerts, messages.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { call } from "./api.ts";
import { roleName } from "./choices.ts";
import { Button, ErrorNote, Mark, markArrived } from "./parts.tsx";
import { Said, useSignedIn } from "./session.tsx";
import { useAction, useLoad } from "./use.ts";

export function Shell({ children }: { children: ReactNode }) {
  const { person, workspace, modules, sampleLoaded, isOwner, say } = useSignedIn();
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
            <nav aria-label="Pages">
              <ul>
                {shown.map((module, i) => <li key={module.name}><NavLink end to={i === 0 ? "/" : `/m/${module.name}`}>{module.title}</NavLink></li>)}
              </ul>
            </nav>
            <nav aria-label="Manage">
              <p className="nav-title">Manage</p>
              <ul>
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
          <aside className="sample" aria-label="Sample data"><strong>Sample data</strong> <span>You're looking at Quillmere Shifts, a made-up company.{" "}
            {isOwner && <Link to="/settings#sample">Remove it</Link>}</span></aside>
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
