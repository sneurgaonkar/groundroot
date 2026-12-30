// The part of Settings about two-step sign-in.
import { useState } from "react";
import { Link } from "react-router";
import { TWO_STEP_ROLES } from "../../core/contract.ts";
import { call } from "../api.ts";
import { Form, PasswordField } from "../form.tsx";
import { Button, Dialog, Section, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { BackupCodes, CodeField } from "./two-step.tsx";

const PAGE = "/two-step?back=%2Fsettings%23two-step";

export function TwoStepSettings() {
  const { person, refresh, say } = useSignedIn();
  const required = TWO_STEP_ROLES.includes(person.role);
  const [open, setOpen] = useState<"codes" | "off" | null>(null);
  const close = () => setOpen(null);
  return (
    <Section title="Two-step sign-in" id="two-step" note="A code from your phone after your password. Then a stolen password isn't enough to get in.">
      <p>{person.twoStep ? <Tag tone="good">On</Tag> : <Tag>Off</Tag>}</p>
      {required && <p className="muted">Owners and editors need it, so it can't be turned off.</p>}
      <div className="actions">
        {person.twoStep ? (
          <>
            <Button onClick={() => setOpen("codes")}>Make new backup codes</Button>
            <Link className="button plain" to={PAGE}>Use a new phone</Link>
            {!required && <Button onClick={() => setOpen("off")}>Turn it off</Button>}
          </>
        ) : <Link className="button plain" to={PAGE}>Set it up</Link>}
      </div>
      {open === "codes" && <NewCodes email={person.email} onClose={close} />}
      {open === "off" && (
        <Dialog title="Turn off two-step sign-in?" onClose={close}>
          <Form submit="Turn it off" busyLabel="Turning it off…" danger onCancel={close} onSubmit={async (read) => {
            await call("turnOffTwoStep", { body: { password: read("password"), code: read("code") } });
            close();
            await refresh();
            say("Two-step sign-in is off. Your other devices are signed out, and your keys for AI assistants have ended.");
          }}>
            <p>Your password alone lets anyone in again. Your backup codes stop working.</p>
            <Both email={person.email} />
          </Form>
        </Dialog>
      )}
    </Section>
  );
}

function NewCodes({ email, onClose }: { email: string; onClose: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) {
    return (
      <Dialog key="codes" title="Save your new backup codes" onClose={onClose}>
        <div className="stack">
          <BackupCodes codes={codes} />
          <div className="actions"><Button kind="main" onClick={onClose}>I've saved them</Button></div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog key="form" title="Make new backup codes?" onClose={onClose}>
      <Form submit="Make new codes" busyLabel="Making new codes…" onCancel={onClose} onSubmit={async (read) => setCodes((await call("newBackupCodes", { body: { password: read("password"), code: read("code") } })).backupCodes)}>
        <p>You get ten new ones, and the old ones stop working.</p>
        <Both email={email} />
      </Form>
    </Dialog>
  );
}

export const Both = ({ email }: { email: string }) => (
  <>
    <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
    <PasswordField name="password" label="Your password" />
    <CodeField hint="From your authenticator app, or one of your backup codes." anyCode />
  </>
);
