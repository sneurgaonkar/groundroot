// What belongs to you, behind your initials on the top right.
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { ApiFailure } from "./api.ts";
import { roleName } from "./choices.ts";
import { Icon } from "./icons.tsx";
import { Button, ErrorNote } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";

const initials = (name: string): string => name.trim().split(/\s+/).filter((_, i, all) => i === 0 || i === all.length - 1).map((word) => [...word][0]?.toUpperCase() ?? "").join("");

export function Account({ dark, setDark, leaving: { busy, failure }, signOut }: { dark: boolean; setDark: (dark: boolean) => void; leaving: { busy: boolean; failure: ApiFailure | null }; signOut: () => void }) {
  const { person } = useSignedIn();
  const [open, setOpen] = useState(false);
  const whole = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const shown = open || failure !== null;
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!whole.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("focusin", away); };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div ref={whole} className="account" onKeyDown={(event) => { if (event.key === "Escape" && open) { close(); button.current?.focus(); } }}>
      <button ref={button} type="button" className="account-button" aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!open)}><span className="face" aria-hidden="true">{initials(person.name)}</span><span className="hidden">Your account, {person.name}</span></button>
      <div id={id} className="account-menu" hidden={!shown}>
        <p><strong>{person.name}</strong><span className="muted">{person.email}</span><span className="muted">{roleName(person.role)}</span></p>
        <ul>
          <li><Link to="/settings" onClick={close}>Settings</Link></li>
          <li><Link to="/assistant" onClick={close}>Your AI assistant</Link></li>
        </ul>
        <button type="button" role="switch" aria-checked={dark} className="look" onClick={() => setDark(!dark)}>Dark mode<span className="sky" aria-hidden="true"><span><Icon name={dark ? "moon" : "sun"} size={14} /></span></span></button>
        <div className="account-out"><Button kind="quiet" busy={busy} busyLabel="Signing out…" onClick={signOut}>Sign out</Button></div>
        {failure && <ErrorNote failure={failure} />}
      </div>
    </div>
  );
}
