// The part of Settings about the morning message in the team's chat.
import { useId } from "react";
import { chatNames } from "../core/chat.ts";
import { call } from "./api.ts";
import { ErrorNote, Section } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";
import { useAction } from "./use.ts";

export function MorningSettings() {
  const { workspace: { morningNote: on, chat }, refresh, say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const id = useId();
  const where = chatNames(chat);
  return (
    <Section title="Morning message" id="morning" note={`One message in ${where} at 8 AM in your time zone, with the questions that wait for an answer, the problems and what is new. On a quiet day, none is sent.`}>
      <div className="row-aside">
        <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby={id} aria-disabled={busy || undefined} onClick={() => void run(async () => {
          await call("morningNote", { body: { on: !on } });
          await refresh();
          say(on ? "The morning message is off. Notes go out one by one again." : "The morning message is on. It starts at the next 8 AM.");
        })}><span className="knob" aria-hidden="true" />{busy ? "Saving…" : on ? "On" : "Off"}</button>
        <span id={id}>Send one morning message</span>
      </div>
      {failure && <ErrorNote failure={failure} />}
      <p className="muted">While it is on, approved reviews, notes from automations and problems that can wait go into it. What may mean that someone broke in still goes to {where} at once. It never names a person, a company or a deal.</p>
    </Section>
  );
}
