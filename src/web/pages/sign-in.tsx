import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { call } from "../api.ts";
import { Field, Form, PasswordField } from "../form.tsx";
import { Button, PageHead } from "../parts.tsx";
import { useSession } from "../session.tsx";

/** Kept in the browser's history entry, so a reload doesn't ask for the password again. */
export const CODE_NEXT = { state: { code: true }, replace: true } as const;

export function SignIn() {
  const { refresh, say } = useSession();
  const { state, search } = useLocation();
  const go = useNavigate();
  if ((state as { code?: boolean } | null)?.code) return <CodeStep />;
  return (
    <>
      <PageHead title="Sign in" />
      <Form
        submit="Sign in"
        busyLabel="Signing in…"
        onSubmit={async (read) => {
          const { codeNeeded } = await call("signIn", { body: { email: read("email"), password: read("password") } });
          say("");
          if (codeNeeded) await go(`/sign-in${search}`, CODE_NEXT);
          else await refresh(); // The router then goes back to the page you wanted.
        }}
      >
        <Field name="email" label="Email" type="email" autoComplete="username" />
        <PasswordField name="password" label="Password" />
      </Form>
      <p className="hint">Forgot your password? Ask an owner of this workspace for a reset link. An owner makes one on the People page.</p>
    </>
  );
}

/** The second step. Nobody is signed in until the code is right. */
function CodeStep() {
  const { refresh, say } = useSession();
  const { search } = useLocation();
  const go = useNavigate();
  const [backup, setBackup] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  // Typing the code is all there is to do here, so start in its field.
  useEffect(() => fields.current?.querySelector("input")?.focus(), [backup]);
  return (
    <>
      <PageHead title="Enter your code" lead={backup ? "One of the codes you saved when you set up two-step sign-in." : "From the authenticator app on your phone."} />
      <Form
        submit="Sign in"
        busyLabel="Checking the code…"
        onSubmit={async (read) => {
          const { backupCodesLeft: left } = await call("signInCode", { body: { code: read("code") } });
          await refresh();
          say(left === null ? "" : `You used a backup code, and ${left === 1 ? "1 is" : `${left} are`} left. You can make new ones in Settings.`);
        }}
      >
        <div ref={fields} key={backup ? "backup" : "app"}>
          {backup
            ? <Field name="code" label="Backup code" hint="Ten letters and digits. Each one works once." autoComplete="off" autoCapitalize="none" spellCheck={false} />
            : <Field name="code" label="Code" hint="Six digits. The app shows new ones every 30 seconds." autoComplete="one-time-code" inputMode="numeric" />}
        </div>
      </Form>
      <div className="actions">
        <Button kind="quiet" onClick={() => setBackup(!backup)}>{backup ? "Use the app instead" : "Use a backup code"}</Button>
        <Button kind="quiet" onClick={() => void go(`/sign-in${search}`, { replace: true })}>Start again</Button>
      </div>
      <p className="hint">Lost your phone and your backup codes? Ask an owner to reset your two-step sign-in on the People page.</p>
    </>
  );
}
