// The shared parts every screen and module is built from. Using them is how a
// page gets its four states, keyboard use and wording without extra work.
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import type { ApiFailure } from "./api.ts";
import { Icon, type IconName } from "./icons.tsx";
import { useAction, type Loaded } from "./use.ts";

export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2v20M3 10h18M12 10c0 5-2.5 7.5-6.5 9.5M12 10c0 5 2.5 7.5 6.5 9.5" />
    </svg>
  );
}

let arrived = false;
/** For someone who moves on before the first page has finished loading. */
export const markArrived = (): void => { arrived = true; };
/** Moves focus to the page's title, so a screen reader reads where you are now. */
export const focusTitle = (): void => document.querySelector<HTMLElement>("h1")?.focus();

/** Every page starts with this. It also names the browser tab. */
export function PageHead({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · Groundroot`;
  }, [title]);
  useEffect(() => {
    // On the first load the browser starts at the top by itself. A link to a
    // part of a page is answered by that Section.
    if (arrived && !location.hash) {
      window.scrollTo(0, 0);
      focusTitle();
    }
    arrived = true;
  }, []);
  return (
    <header className="page-head">
      <div>
        <h1 tabIndex={-1}>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </header>
  );
}

/** A titled part of a page, on a card. With an `id`, a link can point straight at it. `open` is for content that has cards of its own. */
export function Section({ title, note, id, open = false, aside, children }: { title: string; note?: ReactNode; id?: string; open?: boolean; /** Beside the title, such as a link to more. */ aside?: ReactNode; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    if (id && location.hash === `#${id}`) {
      heading.current?.focus();
      heading.current?.scrollIntoView();
    }
  }, [id]);
  return (
    <section id={id} aria-labelledby={headingId} className={open ? "section open" : "section"}>
      <div className="section-head">
        <div>
          <h2 id={headingId} ref={heading} tabIndex={-1}>{title}</h2>
          {note && <p className="muted">{note}</p>}
        </div>
        {aside && <div className="section-aside">{aside}</div>}
      </div>
      <div className="section-body">{children}</div>
    </section>
  );
}

export type Row = { id: string; title: ReactNode; detail?: ReactNode; aside?: ReactNode; icon?: IconName };
export function Rows({ items, empty }: { items: Row[]; empty: string }) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="rows">
      {items.map((item) => (
        <li key={item.id}>
          {item.icon && <span className="tile small"><Icon name={item.icon} size={16} /></span>}
          <div className="row-main">
            <span className="row-title">{item.title}</span>
            {item.detail && <span className="muted">{item.detail}</span>}
          </div>
          {item.aside && <div className="row-aside">{item.aside}</div>}
        </li>
      ))}
    </ul>
  );
}

/** A short label. The word carries the meaning, the color only helps. */
export const Tag = ({ tone = "plain", children }: { tone?: "plain" | "strong" | "good" | "warn" | "bad"; children: ReactNode }) => <span className={`tag ${tone}`}>{children}</span>;

type ButtonProps = { kind?: "main" | "plain" | "danger" | "quiet"; type?: "button" | "submit"; busy?: boolean; busyLabel?: string; onClick?: () => void; label?: string; /** For a button that opens more on the page. */ expanded?: boolean; children: ReactNode };
/** While busy it keeps focus and its place, says what is happening, and ignores clicks. */
export function Button({ kind = "plain", type = "button", busy = false, busyLabel, onClick, label, expanded, children }: ButtonProps) {
  return (
    <button type={type} className={`button ${kind}`} aria-label={busy ? undefined : label} aria-expanded={expanded} aria-disabled={busy || undefined} onClick={busy ? undefined : onClick}>
      {busy ? (busyLabel ?? "Working…") : children}
    </button>
  );
}

// --- The four states ---

/** The shape of what is coming, not a spinner. */
export function Skeleton({ rows = 4, name = "this page" }: { rows?: number; name?: string }) {
  return (
    <div>
      <p role="status" className="hidden">Loading {name}</p>
      <div className="skeleton" aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => <div key={i}><span /><span /></div>)}
      </div>
    </div>
  );
}

export function Empty({ title, children, action, icon = "empty" }: { title: string; children: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty">
      <span className="tile"><Icon name={icon} size={22} /></span>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

const NO_POINT_IN_RETRYING = ["not_found", "no_access", "module_off"];

export function ErrorNote({ failure, retry, busy }: { failure: ApiFailure; retry?: () => void; busy?: boolean }) {
  return (
    <div className="note bad" role="alert" tabIndex={-1}>
      <Icon name="bad" />
      <p><strong>{failure.what}</strong></p>
      <p>{failure.next}</p>
      <p className="ref">Reference code: <code>{failure.ref ?? failure.code}</code></p>
      {retry && (NO_POINT_IN_RETRYING.includes(failure.code)
        ? <Link className="button plain" to="/">Go to the first page</Link>
        : <Button onClick={retry} busy={busy} busyLabel="Trying again…">Try again</Button>)}
    </div>
  );
}

export const LateNote = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="note warn" role="note">
    <Icon name="warn" />
    <p><strong>{title}</strong></p>
    <p>{children}</p>
  </div>
);

/** Shows the right state for something being loaded. */
export function Load<T>({ from, name, rows, children }: { from: Loaded<T>; name: string; rows?: number; children: (data: T) => ReactNode }) {
  if (from.data === null) {
    return from.failure ? <ErrorNote failure={from.failure} retry={() => void from.reload()} busy={from.busy} /> : <Skeleton name={name} rows={rows} />;
  }
  return (
    <>
      {from.failure && (
        <LateNote title="This may be out of date.">
          We couldn't refresh {name}, so you're seeing the last version we got.{" "}
          <Button onClick={() => void from.reload()} busy={from.busy} busyLabel="Trying again…">Try again</Button>
        </LateNote>
      )}
      {children(from.data)}
    </>
  );
}

// --- Dialogs ---

/** A real <dialog>: the browser keeps focus inside, closes on Escape and gives focus back. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = useRef(false);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    open.current = true;
    return () => {
      open.current = false;
      element.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      // Escape asks first, with "cancel". Closing through React leaves no moment
      // in which the dialog looks closed but still takes the next click.
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClose={() => { if (open.current) onClose(); }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Asks before anything that is hard to undo. The safe choice comes first. */
export function Confirm({ title, children, yes, busyLabel, danger, onYes, onClose }: { title: string; children: ReactNode; yes: string; busyLabel: string; danger?: boolean; onYes: () => Promise<unknown>; onClose: () => void }) {
  const { busy, failure, run } = useAction();
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="stack">
        {children}
        {failure && <ErrorNote failure={failure} />}
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind={danger ? "danger" : "main"} busy={busy} busyLabel={busyLabel} onClick={() => void run(onYes).then((ok) => { if (ok) onClose(); })}>{yes}</Button>
        </div>
      </div>
    </Dialog>
  );
}
