// /invite#<token> and /reset#<token>. The part after # never reaches a server
// by itself, and it leaves the address bar as soon as it is read.
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../api.ts";
import { roleName } from "../choices.ts";
import { Field, Form, PasswordField } from "../form.tsx";
import { ErrorNote, Load, PageHead } from "../parts.tsx";
import { useSession } from "../session.tsx";
import { CODE_NEXT } from "./sign-in.tsx";
import { useLoad } from "../use.ts";

export default function PrivateLink() {
  const { hash, pathname } = useLocation();
  const go = useNavigate();
  const [token, setToken] = useState(() => hash.slice(1));
  useEffect(() => {
    if (!hash) return;
    setToken(hash.slice(1));
    void go(pathname, { replace: true });
  }, [hash, pathname, go]);

  if (token.length < 20 || token.length > 100) {
    return (
      <>
        <PageHead title="This link is incomplete" />
        <ErrorNote failure={new ApiFailure("link_incomplete", "Part of the link is missing.", "Open the whole link again, exactly as you got it. If that doesn't work, ask an owner for a new one.")} />
      </>
    );
  }
  return <Opened key={token} token={token} isInvite={pathname === "/invite"} />;
}

function Opened({ token, isInvite }: { token: string; isInvite: boolean }) {
  const link = useLoad("lookUpLink", { body: { token } });
  const title = !link.data ? (isInvite ? "Your invite" : "Set a new password") : link.data.purpose === "invite" ? `Join ${link.data.workspaceName}` : "Set a new password";
  return (
    <>
      <PageHead title={title} />
      <Load from={link} name="your link" rows={3}>{(data) => <Accept token={token} link={data} />}</Load>
    </>
  );
}

function Accept({ token, link }: { token: string; link: Returns<"lookUpLink"> }) {
  const { refresh, say } = useSession();
  const go = useNavigate();
  const isInvite = link.purpose === "invite";
  return (
    <>
      <p>{isInvite ? `You're invited as ${roleName(link.role).toLowerCase()} with ${link.email}. You'll sign in with that address.` : `This is for the account ${link.email}.`}</p>
      <Form
        submit={isInvite ? "Join" : "Save the new password"}
        busyLabel="Saving…"
        onSubmit={async (read) => {
          const { codeNeeded } = await call("acceptLink", { body: { token, password: read("password"), ...(isInvite && { name: read("name") }) } });
          await refresh();
          say(isInvite ? "Your account is ready." : "Your new password is saved.");
          if (codeNeeded) await go("/sign-in", CODE_NEXT);
          else await go("/", { replace: true });
        }}
      >
        {isInvite && <Field name="name" label="Your name" autoComplete="name" />}
        {/* Lets a password manager save the right address with the new password. */}
        <input type="text" name="username" autoComplete="username" value={link.email} readOnly hidden />
        <PasswordField name="password" label={isInvite ? "Choose a password" : "New password"} isNew hint="At least 12 characters. A few random words work well." />
      </Form>
    </>
  );
}
