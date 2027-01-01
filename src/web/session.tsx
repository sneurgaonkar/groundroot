// Who is signed in, what they may open, and the short message after an action.
import { createContext, Fragment, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Returns } from "../core/contract.ts";
import { isOpen, pagesFor, type Page } from "../core/page-list.ts";
import { call, listenForSignedOut, type ApiFailure } from "./api.ts";
import { forget } from "./kept.ts";
import { asFailure } from "./use.ts";

export type Session = Returns<"session">;
type Shared = {
  session: Session;
  /** Asks again, after anything that changes who is signed in or what they see. */
  refresh: () => Promise<void>;
  /** Shows a short message, which screen readers also read out. */
  say: (message: string) => void;
  said: string;
};
const SessionContext = createContext<Shared | null>(null);

export function useSession(): Shared {
  const shared = use(SessionContext);
  if (!shared) throw new Error("useSession needs a SessionProvider above it");
  return shared;
}

/** Everything inside the signed-in frame has a person and a workspace. */
export function useSignedIn() {
  const { session, ...rest } = useSession();
  if (!session.person || !session.workspace) throw new Error("useSignedIn was used on a public page");
  return { ...rest, person: session.person, workspace: session.workspace, modules: session.modules, sampleLoaded: session.sampleLoaded, sampleMixed: session.sampleMixed, isOwner: session.person.role === "owner" };
}

/** Always on the page, so that a screen reader notices when its text changes. */
export function Said() {
  const { said } = useSession();
  return <p role="status" className={said ? "said" : "hidden"}>{said}</p>;
}

/** Someone else, or the same person with another role, sees other things. */
const whoOf = (session: Session | null): string | null => (session?.person ? `${session.person.id} ${session.person.role}` : null);
/** Longer than a good connection needs to say who is signed in. */
const LOOK_MS = 3_000;

export function SessionProvider({ loading, failed, children }: { loading: ReactNode; failed: (failure: ApiFailure, retry: () => void) => ReactNode; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [said, say] = useState("");

  const last = useRef<Session | null>(null);
  /** Goes up when one person takes the place of another, so that every page starts over and nothing of the first one stays. */
  const [turn, setTurn] = useState(0);
  const accept = useCallback((next: Session) => {
    const [was, is] = [whoOf(last.current), whoOf(next)];
    // What was started before the first answer belongs to the same person: the same cookie went with both.
    if (last.current && (was !== is || last.current.sampleLoaded !== next.sampleLoaded)) forget();
    if (was && is && was !== is) setTurn((n) => n + 1);
    last.current = next;
    setSession(next);
  }, []);
  const refresh = useCallback(async () => accept(await call("session")), [accept]);
  const first = useCallback(async () => {
    setFailure(null);
    try {
      await refresh();
    } catch (error) {
      setFailure(asFailure(error));
    }
  }, [refresh]);

  useEffect(() => {
    void first();
    // The page that was refused shows its own error if this check fails too.
    listenForSignedOut(() => void refresh().catch(() => undefined));
  }, [first, refresh]);

  useEffect(() => {
    const person = session?.person;
    if (!person) return;
    // Someone may have signed out in another tab, or the session ran out. A tab
    // that comes back into view must not keep showing what it had. If nothing
    // changed, nothing is drawn again, so a half-filled form stays as it is.
    const look = async () => {
      const now = await call("session").catch(() => null); // no connection: what is shown stays, and the next request says so
      if (now && last.current === session && (whoOf(now) !== whoOf(session) || now.sampleLoaded !== session.sampleLoaded)) accept(now);
    };
    const onVisible = () => { if (document.visibilityState === "visible") void look(); };
    // The browser can bring back a whole page as it was, after "Back". It stays
    // empty until we know that it still belongs to the person in front of it.
    const show = (shown: boolean) => { document.documentElement.hidden = !shown; };
    const onLeave = (event: PageTransitionEvent) => { if (event.persisted) show(false); };
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) void Promise.race([look(), new Promise((done) => setTimeout(done, LOOK_MS))]).then(() => show(true));
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("pageshow", onReturn);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("pagehide", onLeave); window.removeEventListener("pageshow", onReturn); };
  }, [session, accept]);

  const shared = useMemo(() => session && { session, refresh, say, said }, [session, refresh, said]);
  if (failure) return failed(failure, () => void first());
  if (!shared) return loading;
  return <SessionContext value={shared}><Fragment key={turn}>{children}</Fragment></SessionContext>;
}

/** The pages this person can open, for the menu's search and for links from an answer. */
export function usePages(): Page[] {
  const { modules, person } = useSignedIn();
  return useMemo(() => pagesFor(person.role, modules), [person.role, modules]);
}
/** A page that is switched off, or closed to this role, gets no link. */
export function useOpenLink() {
  const pages = usePages();
  return (link: string | null): string | null => (link !== null && isOpen(pages, link) ? link : null);
}

/** Modules come and go, so nothing here links to one that isn't there. */
export function useCanOpen() {
  const { modules, person } = useSignedIn();
  return (name: string) => modules.some((module) => module.name === name && module.enabled && module.roles.includes(person.role));
}
