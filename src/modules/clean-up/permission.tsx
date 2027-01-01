import { useState } from "react";
import { Link } from "react-router";
import { call, checkFields } from "../../web/api.ts";
import { Form, PasswordField } from "../../web/form.tsx";
import { Button, Confirm, Dialog, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useCleanUp } from "./shared.tsx";

const STEPS = [
  "In HubSpot, open Development, then Keys, then Service keys, and press Create service key. Name it Groundroot changes.",
  "Press Add new scope and tick exactly these two: crm.objects.deals.read and crm.objects.deals.write. Then press Update.",
  "Press Create and confirm. Open the key, press Show, then Copy, and paste it below.",
];

/** Off until an owner turns it on, with a key of its own. */
export function Permission() {
  const { body: { tool }, refresh } = useCleanUp();
  const { isOwner, say } = useSignedIn();
  const [open, setOpen] = useState<"allow" | "end" | null>(null);
  const on = tool?.writes ?? false;
  return (
    <Section title="Permission to change deals" id="permission" note="Everywhere else, Groundroot only reads." aside={<Tag tone={on ? "strong" : "plain"}>{on ? "On" : "Off"}</Tag>}>
      {on ? <p>Groundroot can change the close dates of deals in HubSpot. It does that only for the ones someone approves here, 100 at a time at most.</p>
        : tool ? <p>Groundroot can't change anything in HubSpot. {isOwner ? "You can let it change close dates that someone approves here. It never changes anything else." : "An owner can let it change close dates that someone approves here."}</p>
        : <p>Groundroot changes deals only in HubSpot, once it is connected with a key. In Salesforce, Attio, Pipedrive or any other CRM it changes nothing: it lists what it finds, and you change it there. {isOwner ? <Link to="/m/connections#hubspot">Connect HubSpot</Link> : "Only an owner can connect it."}</p>}
      {isOwner && tool && <div className="actions">{on ? <Button onClick={() => setOpen("end")}>Turn it off</Button> : <Button onClick={() => setOpen("allow")}>Let Groundroot change close dates</Button>}</div>}
      {open === "allow" && tool && <Allow id={tool.id} onClose={() => setOpen(null)} />}
      {open === "end" && tool && (
        <Confirm title="Turn off changes in HubSpot?" yes="Turn it off" busyLabel="Turning off…" onClose={() => setOpen(null)} onYes={async () => { await call("endChanges", { params: { id: tool.id } }); say("Off. Groundroot has forgotten the key."); await refresh(); }}>
          <p>Groundroot forgets the second key at once. Approved changes that haven't left yet don't happen, and you can't undo earlier ones from here until you turn it on again.</p>
          <p className="muted">The key itself keeps working until you delete it in HubSpot, under Service keys.</p>
        </Confirm>
      )}
    </Section>
  );
}

function Allow({ id, onClose }: { id: string; onClose: () => void }) {
  const { refresh } = useCleanUp();
  const { say } = useSignedIn();
  return (
    <Dialog title="Let Groundroot change close dates" onClose={onClose}>
      <div className="stack">
        <p>This needs a second key, so that you can take this right away at any time without stopping your numbers. HubSpot's permission covers everything about a deal. Groundroot has its own rule and changes only the close date.</p>
        <ol className="steps">{STEPS.map((item) => <li key={item}>{item}</li>)}</ol>
        <Form submit="Turn on" busyLabel="Checking the key…" onCancel={onClose} onSubmit={async (read) => {
          const [key, password] = [read("key").trim(), read("password")];
          const missing = { ...(!key && { key: "Paste the key." }), ...(!password && { password: "Enter your password." }) };
          if (Object.keys(missing).length > 0) throw checkFields(missing);
          await call("allowChanges", { params: { id }, body: { key, password } });
          say("On. Groundroot can now change the close dates that someone approves.");
          await refresh();
          onClose();
        }}>
          <PasswordField name="key" label="Second service key" isNew hint="It is encrypted before it is saved, and never shown again." />
          <PasswordField name="password" label="Your Groundroot password" />
        </Form>
      </div>
    </Dialog>
  );
}
