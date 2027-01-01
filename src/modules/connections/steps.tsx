// What counts as a signup, the setup steps and real use, and who is left out.
import { useState } from "react";
import { API, type Returns } from "../../core/contract.ts";
import { MOST_STEPS } from "../../signups/shape.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { plural } from "../../web/format.ts";
import { Button, ErrorNote, Load } from "../../web/parts.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { Step, type Next } from "./connect.tsx";

type Rules = Returns<"signupRules">;
type Props = { id: string; go: (next: Next) => Promise<void>; onClose: () => void };
export function SignupSteps({ id, go, onClose }: Props) {
  const saved = useLoad("signupRules", { params: { id } });
  const skip = useAction();
  return (
    <Step title="Say what counts">
      <Load from={saved} name="your steps" rows={4}>
        {(found) => (found.events?.length === 0 && found.rules.signup === null
          ? <><p>PostHog has had no events in the last 30 days, so there is nothing to pick from. Check there that your product sends events, then look again. You can also go on without one and pick it later.</p>
            {skip.failure && <ErrorNote failure={skip.failure} />}
            <div className="actions"><Button busy={skip.busy} busyLabel="Saving…" onClick={() => void skip.run(async () => go(await call("saveSignupRules", { params: { id }, body: { ...found.rules, steps: [], use: null, testers: null } })))}>Go on without one</Button><Button kind="main" busy={saved.busy} busyLabel="Looking again…" onClick={() => void saved.reload()}>Look again</Button></div></>
          : <Rules id={id} found={found} go={go} onClose={onClose} />)}
      </Load>
    </Step>
  );
}

const lines = (text: string) => text.split(/[\s,;]+/).filter(Boolean);
/** Where the first problem stands, in words that say which line it is. */
function complain(issue: { path: PropertyKey[]; message: string }): Error {
  const [field, at, part] = issue.path;
  if (field === "testers") return checkFields({ testers: typeof at === "number" ? `Number ${at + 1} in your list isn't a full email address.` : issue.message });
  if (field === "domains") return checkFields({ domains: typeof at === "number" ? `Number ${at + 1}: ${issue.message}` : issue.message });
  if (field === "steps" && typeof at === "number") return checkFields({ [part === "event" ? `event${at}` : `step${at}`]: issue.message });
  return field === "signup" || field === "use" ? checkFields({ [field]: issue.message }) : new ApiFailure("steps", issue.message, "Change it, then save.");
}

function Rules({ id, found: { rules, testers, ownDomains, events }, go, onClose }: Props & { found: Rules }) {
  const [count, setCount] = useState(Math.max(rules.steps.length, events ? 3 : MOST_STEPS));
  // One that was picked before stays, even if it hasn't happened lately.
  const names = events && [...new Set([...events, ...[rules.signup, rules.use, ...rules.steps.map((one) => one.event)].filter((one) => one !== null)])];
  const list = (names ?? []).map((name) => ({ value: name, label: name }));
  const options = [{ value: "", label: "Pick an event" }, ...list], orNone = [{ value: "", label: "We don't have one yet" }, ...list];
  const rows = Array.from({ length: count }, (_, i) => i);
  return (
    <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
      const steps = rows.map((i) => ({ i, name: read(`step${i}`).trim(), event: events ? read(`event${i}`) || null : null })).filter((one) => one.name !== "" || one.event !== null);
      const missing: Record<string, string> = {};
      for (const one of steps) {
        if (one.name === "") missing[`step${one.i}`] = "Give this step a name.";
        if (events && one.event === null) missing[`event${one.i}`] = "Pick the event for this step.";
      }
      if (Object.keys(missing).length > 0) throw checkFields(missing);
      const typed = lines(read("testers"));
      const checked = API.saveSignupRules.body.safeParse({
        signup: (events && read("signup")) || null, ...(events && { dailyTotals: read("dailyTotals") === "yes" }), use: (events && read("use")) || null, steps: steps.map(({ name, event }) => ({ name, event })), domains: lines(read("domains")),
        testers: typed.length > 0 ? typed : read("noTesters") === "yes" ? [] : null,
      });
      if (!checked.success) throw complain(checked.error.issues[0]!);
      await go(await call("saveSignupRules", { params: { id }, body: checked.data }));
    }}>
      {events && <SelectField name="signup" label="Someone signed up" options={orNone} value={rules.signup ?? ""} hint="The event your product sends once for each new person. The most frequent events of the last 30 days are listed. Without one, PostHog stays connected and nobody is counted. Come back here once you have it." />}
      <fieldset className="field">
        <legend>Setup steps, in order</legend>
        <p className="hint">{events ? "What someone does between signing up and real use, such as inviting a colleague. Leave out what you don't have." : "Name the steps in the same order as the columns of your file. Leave the rest empty."}</p>
        {rows.map((i) => (
          <div key={i} className="step-row">
            <Field name={`step${i}`} label={`Name of step ${i + 1}`} defaultValue={rules.steps[i]?.name ?? ""} autoComplete="off" maxLength={60} />
            {events && <SelectField name={`event${i}`} label={`Event of step ${i + 1}`} options={options} value={rules.steps[i]?.event ?? ""} />}
          </div>
        ))}
        {count < MOST_STEPS && <Button onClick={() => setCount(count + 1)}>Add a step</Button>}
      </fieldset>
      {events && <SelectField name="use" label="First real use" options={orNone} value={rules.use ?? ""} hint="The event that shows your product did its job for someone, such as a finished rota. Coming back is counted by the same event. Without one, the report stops at your setup steps." />}
      {events && <CheckField name="dailyTotals" label="Also keep daily totals of every event" checked={rules.dailyTotals} hint="How often each event happened on each day, and how many different people did it. Never who. It fills the Product events report, and works without a signup event. Turn it off, and the totals are deleted here." />}
      <h4>Who doesn't count</h4>
      {ownDomains.length > 0 && <p>Everyone at {new Intl.ListFormat("en-US").format(ownDomains)} is left out already, because that is your own team.</p>}
      <TextAreaField name="domains" label="Email domains to leave out" defaultValue={rules.domains.join("\n")} autoCapitalize="none" spellCheck={false} hint="One on each line, such as an agency you work with." />
      <TextAreaField name="testers" label="Testers to leave out" defaultValue="" autoCapitalize="none" spellCheck={false}
        hint={testers === 0 ? "One full email address on each line. They are kept as one-way fingerprints." : `${plural(testers, "tester is", "testers are")} on the list. They are kept as one-way fingerprints, so we can't show them. What you type here replaces the whole list.`} />
      {testers > 0 && <CheckField name="noTesters" label="Take all testers off the list" checked={false} />}
      <p className="muted">{events ? "Daily totals count everyone, your team too. If you change something, all signups are read again, which can take a few minutes." : "This goes for the people in your newest file. Someone who was only in an older file stays as they were."}</p>
    </Form>
  );
}
