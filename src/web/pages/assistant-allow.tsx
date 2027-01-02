// The page that an AI assistant opens when someone connects it. It says who
// really asks and what it could read. Nothing is given without pressing Allow.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../api.ts";
import { roleName } from "../choices.ts";
import { Form, PasswordField } from "../form.tsx";
import { ErrorNote, Load, PageHead, Section } from "../parts.tsx";
import { CanRead } from "../reads.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

/** Another website can put this page under a click that was meant for something else. So a click counts only after someone could have looked. */
const LOOK_MS = 1_000;
function useSeen() {
  const seen = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const again = () => {
      clearTimeout(timer);
      seen.current = false;
      if (document.visibilityState === "visible") timer = setTimeout(() => { seen.current = true; }, LOOK_MS);
    };
    again();
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => { clearTimeout(timer); window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, []);
  return seen;
}

export default function AssistantAllow() {
  const asked = useLocation().search.slice(1);
  if (!asked) {
    return (
      <>
        <PageHead title="No assistant is asking" />
        <ErrorNote failure={new ApiFailure("nobody_asks", "Your AI assistant opens this page when you connect it. You came here without one.", "Start in your assistant. The steps are in Groundroot, under Your AI assistant.")} />
      </>
    );
  }
  return <Asks key={asked} asked={asked} />;
}

function Asks({ asked }: { asked: string }) {
  const program = useLoad("lookAtProgram", { body: { asked } });
  return (
    <>
      <PageHead title={program.data ? `Let ${program.data.host} read your Groundroot?` : "An AI assistant wants to connect"} />
      <Load from={program} name="who is asking" rows={5}>{(data) => <Question asked={asked} program={data} />}</Load>
    </>
  );
}

function Question({ asked, program }: { asked: string; program: Returns<"lookAtProgram"> }) {
  const { person, workspace } = useSignedIn();
  const [gone, setGone] = useState(false);
  const refuse = useAction();
  const seen = useSeen();
  const answer = async (allow: boolean, password?: string) => {
    const { to } = await call("answerProgram", { body: { asked, allow, ...(password && { password }) } });
    setGone(true);
    location.assign(to);
  };
  const back = program.onThisComputer ? "a program on this computer" : program.back;
  if (gone) return <p role="status">Taking you back to {back}. You can close this page if nothing happens.</p>;
  return (
    <div className="stack">
      <dl className="asks">
        <div><dt>Who asks</dt><dd><strong>{program.host}</strong>, which calls itself “{program.name}”</dd></div>
        <div><dt>Where you go next</dt><dd>{back}</dd></div>
        <div><dt>As whom it reads</dt><dd>{person.name}, {roleName(person.role).toLowerCase()} of {workspace.name}</dd></div>
      </dl>
      {program.onThisComputer && <div className="note warn"><p><strong>The answer goes to a program on this computer.</strong> Any program here could have asked in this name. Go on only if you just started connecting one.</p></div>}
      {!program.known && <div className="note warn"><p><strong>We don't know this assistant.</strong> That doesn't make it bad, but check that {program.host} is the website of the assistant you use.</p></div>}
      <Section title="What you allow"><CanRead /></Section>
      <p>What you ask it for goes to the company behind it. Press Allow only if you just started this yourself. It stays connected until you disconnect it, for a year at most, and ends by itself after 30 days without use.</p>
      {refuse.failure && <ErrorNote failure={refuse.failure} />}
      <Form submit="Allow" busyLabel="Connecting…" onCancel={() => void refuse.run(() => answer(false))} onSubmit={async (read) => {
        if (!seen.current) throw new ApiFailure("too_soon", "That was quick, so nothing was given yet.", "Check who is asking. Then press Allow again.");
        await answer(true, program.passwordNeeded ? read("password") : undefined);
      }}>
        {program.passwordNeeded && (
          <>
            <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
            <PasswordField name="password" label="Your password" hint="You signed in a while ago, so this makes sure that it's you." />
          </>
        )}
      </Form>
    </div>
  );
}
