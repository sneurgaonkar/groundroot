// The part of Settings about calls: the owner's word, and how long transcripts stay.
import { useState } from "react";
import { KEEP_DAYS } from "../../core/api/calls.ts";
import { call } from "../api.ts";
import { Field, Form } from "../form.tsx";
import { dayOf, plural } from "../format.ts";
import { Button, Confirm, Load, Section } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useLoad } from "../use.ts";
import { ConsentForm } from "./consent.tsx";

export function CallSettings() {
  const { workspace, say } = useSignedIn();
  const state = useLoad("callsState");
  const [withdrawing, setWithdrawing] = useState(false);
  const [asking, setAsking] = useState<{ days: number; calls: number } | null>(null);
  const keep = async (days: number) => {
    await call("keepCalls", { body: { days } });
    await state.reload();
    say(`Transcripts are deleted after ${plural(days, "day")}.`);
  };
  return (
    <Section title="Calls" id="calls" note="What may come in, and how long it stays.">
      <Load from={state} name="the settings for calls" rows={2}>
        {({ consent, keepDays }) => (
          <div className="stack">
            {consent ? (
              <>
                <p>{consent.by ?? "An owner who has left"} confirmed on {dayOf(consent.at, workspace.timeZone)} that everyone on your calls is told and agrees, and that calls with patient data stay out.</p>
                <div className="actions"><Button onClick={() => setWithdrawing(true)}>Withdraw this</Button></div>
              </>
            ) : <><p>No transcript comes in until you confirm this.</p><ConsentForm onDone={state.reload} /></>}
            <Form key={keepDays} submit="Save days" busyLabel="Saving…" onSubmit={async (read) => {
              const days = Number(read("days"));
              // Fewer days delete something tonight, so the person hears how much first.
              const calls = days < keepDays && days >= KEEP_DAYS.min ? (await call("olderCalls", { query: { days: String(Math.floor(days)) } })).calls : 0;
              if (calls > 0) setAsking({ days, calls });
              else await keep(days);
            }}>
              <Field name="days" type="number" inputMode="numeric" label="Delete transcripts after this many days" min={KEEP_DAYS.min} max={KEEP_DAYS.max} defaultValue={keepDays} hint={`Counted from the day of the call, from ${KEEP_DAYS.min} to ${KEEP_DAYS.max}. The transcript, its file and quotes that nobody approved go. The call itself and approved quotes stay.`} />
            </Form>
          </div>
        )}
      </Load>
      {withdrawing && (
        <Confirm title="Withdraw the consent for calls?" yes="Withdraw it" busyLabel="Withdrawing…" danger onClose={() => setWithdrawing(false)} onYes={async () => {
          await call("withdrawConsent");
          await state.reload();
          say("Withdrawn. No new transcript comes in.");
        }}>
          <p>From now on, nobody can upload a transcript. Fireflies, Fathom, Zoom and Granola are disconnected, and their keys are forgotten.</p>
          <p>Calls that are here already stay until their time is over. To delete them sooner, open a call on the Voices page, or delete a source's data under Connections.</p>
        </Confirm>
      )}
      {asking && (
        <Confirm title={`Delete ${plural(asking.calls, "transcript")} tonight?`} yes={`Keep ${plural(asking.days, "day")} and delete`} busyLabel="Saving…" danger onClose={() => setAsking(null)} onYes={() => keep(asking.days)}>
          <p>{plural(asking.calls, "call")} {asking.calls === 1 ? "is" : "are"} older than {plural(asking.days, "day")}. Tonight, what was said on {asking.calls === 1 ? "it" : "them"} goes for good, with every quote that nobody approved.</p>
        </Confirm>
      )}
    </Section>
  );
}
