// Setting up two-step sign-in, or moving it to a new phone: password, QR code,
// first code, backup codes. An owner or editor without it lands here after signing in.
import { useId, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { TWO_STEP_ROLES, type Returns } from "../../core/contract.ts";
import { call } from "../api.ts";
import { safeBack } from "../back.ts";
import { Field, Form, PasswordField } from "../form.tsx";
import { Button, ErrorNote, PageHead } from "../parts.tsx";
import { qrCode, qrPath } from "../qr.ts";
import { useSession } from "../session.tsx";
import { Trail } from "../trail.tsx";
import { useAction } from "../use.ts";

const STEPS = ["Password", "Phone", "Backup codes"];
type Started = Returns<"startTwoStep">;

export default function TwoStep() {
  const { session: { person }, refresh, say } = useSession();
  const [query] = useSearchParams();
  const go = useNavigate();
  const [started, setStarted] = useState<Started | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  if (!person) return null; // signed out a moment ago: the router is about to leave
  const required = TWO_STEP_ROLES.includes(person.role) && !person.twoStep;
  const back = safeBack(query.get("back"));

  if (codes) {
    return (
      <>
        <Trail steps={STEPS} at={2} />
        <PageHead key="codes" title="Save your backup codes" lead="Two-step sign-in is on. If you ever lose your phone, one of these codes gets you in." />
        <BackupCodes codes={codes} />
        <div className="actions">
          <Button kind="main" onClick={() => void refresh().catch(() => undefined).then(() => { say("Two-step sign-in is on."); return go(back, { replace: true }); })}>I've saved them</Button>
        </div>
      </>
    );
  }
  if (started) {
    return (
      <>
        <Trail steps={STEPS} at={1} />
        <PageHead key="scan" title="Add Groundroot to your app" lead="Then type the code it shows." />
        <Scan started={started} />
        <Form
          submit="Turn it on"
          busyLabel="Checking the code…"
          onCancel={() => setStarted(null)}
          onSubmit={async (read) => setCodes((await call("confirmTwoStep", { body: { sealed: started.sealed, code: read("code") } })).backupCodes)}
        >
          <CodeField hint="Six digits. The app shows new ones every 30 seconds." />
        </Form>
      </>
    );
  }
  return (
    <>
      <Trail steps={STEPS} at={0} />
      <PageHead
        key="start"
        title={person.twoStep ? "Use a new phone" : "Set up two-step sign-in"}
        lead={person.twoStep ? "Your old phone keeps working until the new one does." : required ? "Owners and editors need it, because their accounts open customer calls and can change things. It takes about two minutes." : "Then a stolen password isn't enough to get in."}
      />
      <p>You need an authenticator app on your phone. Password managers often have one built in. If you have none yet, search your phone's app store for "authenticator".</p>
      <Form
        submit="Continue"
        busyLabel="Checking…"
        onSubmit={async (read) => setStarted(await call("startTwoStep", { body: { password: read("password"), ...(person.twoStep && { code: read("code") }) } }))}
      >
        <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
        <PasswordField name="password" label="Your password" hint="Once more, to be sure it's you." />
        {person.twoStep && <CodeField hint="From your old phone, or one of your backup codes." anyCode />}
      </Form>
      {required ? <Leave /> : <p><Link to={back}>Not now</Link></p>}
    </>
  );
}

function Leave() {
  const { refresh } = useSession();
  const { busy, failure, run } = useAction();
  return (
    <div className="stack">
      {failure && <ErrorNote failure={failure} />}
      <p className="hint">No phone with you? Nothing is lost if you do this later.</p>
      <div className="actions"><Button kind="quiet" busy={busy} busyLabel="Signing out…" onClick={() => void run(async () => { await call("signOut"); await refresh(); })}>Sign out</Button></div>
    </div>
  );
}

/** `anyCode` also takes a backup code, which has letters, so the phone shows its full keyboard. */
export const CodeField = ({ label = "Code", hint, anyCode = false }: { label?: string; hint: string; anyCode?: boolean }) => (
  <Field name="code" label={label} hint={hint} autoComplete={anyCode ? "off" : "one-time-code"} inputMode={anyCode ? "text" : "numeric"} autoCapitalize="none" spellCheck={false} />
);

/** The picture for a second screen, and the same key as a link and as text for everyone else. */
function Scan({ started: { link, key } }: { started: Started }) {
  const grid = useMemo(() => qrCode(link), [link]);
  const id = useId();
  return (
    <div className="stack">
      {grid && (
        <>
          <p>In the app, choose to add an account and scan this:</p>
          <svg className="qr" viewBox={`-4 -4 ${grid.length + 8} ${grid.length + 8}`} role="img" aria-label="QR code for your authenticator app. The same key is below as text.">
            <rect x="-4" y="-4" width="100%" height="100%" />
            <path d={qrPath(grid)} />
          </svg>
        </>
      )}
      <p>On this phone already? <a href={link}>Open it in your app</a></p>
      <div>
        <p id={id}>Or type this key into the app:</p>
        <p className="key"><code aria-labelledby={id}>{key.match(/.{4}/g)!.join(" ")}</code></p>
      </div>
    </div>
  );
}

export function BackupCodes({ codes }: { codes: string[] }) {
  const [note, setNote] = useState("");
  const text = codes.join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Copied.");
    } catch {
      setNote("Your browser didn't allow copying. Download them, or write them down.");
    }
  };
  const save = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`Groundroot backup codes for ${location.host}\nEach one works once.\n\n${text}\n`], { type: "text/plain" }));
    link.download = "groundroot-backup-codes.txt";
    link.click();
    // The browser needs the address until it has started saving.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    setNote("Downloaded. Move the file somewhere safe.");
  };
  return (
    <div className="stack">
      <p>Each code works once. Keep them in your password manager or on paper, not only on the phone you just used. <strong>We can't show them again.</strong></p>
      <ul className="codes" aria-label="Backup codes">{codes.map((code) => <li key={code}><code>{code}</code></li>)}</ul>
      <div className="actions">
        <Button onClick={() => void copy()}>Copy</Button>
        <Button onClick={save}>Download</Button>
      </div>
      <p role="status">{note}</p>
    </div>
  );
}
