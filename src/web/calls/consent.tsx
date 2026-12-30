// The owner's word before the first transcript. The same form stands on the
// Voices page and in Settings.
import { call, checkFields } from "../api.ts";
import { CheckField, Form } from "../form.tsx";
import { useSignedIn } from "../session.tsx";

export function ConsentForm({ onDone }: { onDone: () => Promise<unknown> }) {
  const { say } = useSignedIn();
  return (
    <div className="stack">
      <p>Some US states only allow a recording when everyone on the call agrees. California, Florida, Illinois, Pennsylvania and Washington are among them, and a call can cross state lines. Ask your own lawyer what applies to you.</p>
      <p>Groundroot never records or joins a call. It reads transcripts that your recorder made, or files that you upload. If the Voices page is on, Cloudflare's AI reads each new one once, in your own Cloudflare account.</p>
      <Form submit="Confirm" busyLabel="Saving…" onSubmit={async (read) => {
        const missing = Object.fromEntries(["everyoneAgrees", "noPatients"].filter((name) => read(name) !== "yes").map((name) => [name, "Tick this to go on."]));
        if (Object.keys(missing).length > 0) throw checkFields(missing);
        await call("confirmConsent", { body: { everyoneAgrees: true, noPatients: true } });
        await onDone();
        say("Confirmed. Transcripts can come in now.");
      }}>
        <CheckField name="everyoneAgrees" label="We tell everyone on our calls that they are recorded, and we get their agreement" checked={false} hint="This is for the whole company, and for every call that comes in here. Your answer goes in the activity log with your name." />
        <CheckField name="noPatients" label="We keep out every call that holds patient data" checked={false} hint="Groundroot isn't built for health information that HIPAA protects. If you work in healthcare, don't connect or upload such calls." />
      </Form>
    </div>
  );
}
