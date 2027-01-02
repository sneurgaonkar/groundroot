// The builder: when, only if, then, and maybe later. What comes out stands
// above it as one sentence and changes with every choice.
import { useState } from "react";
import { ABOUT, canName, MOVED, PICK, ruleSentence, textFor, WEEKDAYS, WHEN_GROUPS } from "../../automations/words.ts";
import { BLANKS, canAsk, EVENTS, hasOwner, MOST_CONDITIONS, MOST_STEPS, MOVES, type About, type Move, type Rule, type Step, type When } from "../../core/api/automations.ts";
import { clockWords } from "../../core/dates.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { Button, ErrorNote, Load } from "../../web/parts.tsx";
import { asFailure, useLoad } from "../../web/use.ts";
import { asRule, finished, isOneOf, newStep, nextKey, toDraft, withWhen, type Draft, type DraftCondition, type DraftStep } from "./draft.ts";
import { useNames, usePage } from "./shared.tsx";
import { TryDialog } from "./try.tsx";
import { WhereField, whoSees, type Places } from "./where.tsx";

const DOES: Record<Step["do"], string> = { note: "Send a note", question: "Ask the team what to do, under Brain", draft: "Start a draft under Write", change: "Write it down in the list of changes" };
export const CLOCKS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

type Props = { id: string | null; rule: Rule; /** Nobody has looked at its places yet. */ isNew: boolean; /** What the box left open. */ open?: readonly string[]; onClose: () => void };
export function Builder(props: Props) {
  const places = useLoad("automationPlaces");
  return <Load from={places} name="the builder" rows={6}>{(list) => <Build {...props} places={list} />}</Load>;
}

function Build({ id, rule, isNew, open = [], places, onClose }: Props & { places: Places }) {
  const { done, body: { contact } } = usePage();
  const names = useNames();
  const [draft, setDraft] = useState<Draft>(() => toDraft(rule, places, isNew));
  const [trying, setTrying] = useState<Rule | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const change = (part: Partial<Draft>) => setDraft((old) => ({ ...old, ...part }));
  const kind = EVENTS[draft.when];
  const last = draft.steps.length - 1;
  return (
    <>
      <p className="lead automation-says" aria-live="polite">{ruleSentence(asRule(draft), names)}</p>
      <StillOpen open={open} />
      <div className="builder">
        <Form submit={id ? "Save" : "Save, switched off"} busyLabel="Saving…" onCancel={onClose} onSubmit={async () => {
          const body = finished(draft);
          if (id) await call("changeAutomation", { params: { id }, body }); else await call("addAutomation", { body });
          onClose();
          await done(id ? "Saved. The earlier version is kept." : "Saved. Turn it on in the list when you're ready.");
        }}>
          <fieldset className="group stack">
            <legend>When</legend>
            <div className="fields">
              <SelectField name="when" label="What happens" value={draft.when} groups={WHEN_GROUPS.map(([label, whens]) => ({ label, options: whens.map((value) => ({ value, label: PICK[value].charAt(0).toUpperCase() + PICK[value].slice(1) })) }))} onChange={(value) => setDraft((old) => withWhen(old, value as When))} />
              {kind.days !== null && <Field key={`days-${draft.when}`} name="days" inputMode="numeric" label="After how many days" defaultValue={draft.days} onChange={(event) => change({ days: event.target.value })} />}
              {draft.when === "deal_moved" && <SelectField name="move" label="How it moves" value={draft.move} options={MOVES.map((value) => ({ value, label: MOVED[value].charAt(0).toUpperCase() + MOVED[value].slice(1) }))} onChange={(move) => change({ move: move as Move })} />}
              {draft.when === "quiet_list" && <>
                <SelectField name="weekday" label="Every" value={String(draft.weekday)} options={[1, 2, 3, 4, 5, 6, 0].map((n) => ({ value: String(n), label: WEEKDAYS[n]! }))} onChange={(n) => change({ weekday: Number(n) })} />
                <SelectField name="clock" label="At" value={draft.clock} options={CLOCKS.map((value) => ({ value, label: clockWords(value) }))} onChange={(clock) => change({ clock })} />
              </>}
            </div>
            {!contact && NEEDS_CONTACT.includes(draft.when) && <p className="muted">Your CRM doesn't tell Groundroot about emails, calls and meetings yet, so this can't find anything.</p>}
          </fieldset>

          {kind.about && <fieldset className="group stack">
            <legend>Only if</legend>
            {draft.only.length === 0 && <p className="muted">{kind.about === "deal" ? "It acts for every deal." : "It acts for every new lead."}</p>}
            {draft.only.map((one, i) => <Asked key={one.key} one={one} i={i} about={canAsk(draft.when)} places={places} onChange={(next) => change({ only: draft.only.map((other) => (other.key === one.key ? next : other)) })} onRemove={() => change({ only: draft.only.filter((other) => other.key !== one.key) })} />)}
            {draft.only.length < MOST_CONDITIONS && <div className="actions"><Button onClick={() => change({ only: [...draft.only, { key: nextKey(), about: kind.about === "deal" ? "amount_from" : "source", is: "" }] })}>Add a condition</Button></div>}
          </fieldset>}

          <fieldset className="group stack">
            <legend>Then</legend>
            {draft.steps.map((step, i) => (
              <OneStep key={step.key} step={step} i={i} only={draft.steps.length === 1} mayWait={kind.later && i === last} when={draft.when} places={places}
                onChange={(next) => change({ steps: draft.steps.map((other) => (other.key === step.key ? next : other)) })} onRemove={() => change({ steps: draft.steps.filter((other) => other.key !== step.key) })} />
            ))}
            {draft.steps.length < MOST_STEPS && <div className="actions"><Button onClick={() => change({ steps: [...draft.steps.map((step) => ({ ...step, waits: false })), { ...newStep(draft.when), waits: kind.later }] })}>{kind.later ? "And later" : "Add a step"}</Button></div>}
          </fieldset>

          <fieldset className="group stack">
            <legend>Name</legend>
            <Field name="title" label="What it's called" defaultValue={draft.title} maxLength={80} hint="Each note says which automation sent it, so leave out customers' names." onChange={(event) => change({ title: event.target.value })} />
            <CheckField name="anytime" label="Also send notes outside working hours" checked={draft.anytime} hint="Otherwise they wait for the next working day, Monday to Friday from 9 to 5." onChange={(anytime) => change({ anytime })} />
          </fieldset>
          {failure && <ErrorNote failure={failure} />}
          <div className="actions"><Button onClick={() => {
            try { setFailure(null); setTrying({ ...finished({ ...draft, title: draft.title || "Test" }) }); } catch (error) { setFailure(asFailure(error)); }
          }}>Test it first</Button></div>
        </Form>
      </div>
      {trying && <TryDialog rule={trying} onClose={() => setTrying(null)} />}
    </>
  );
}
export const NEEDS_CONTACT: readonly When[] = ["deal_quiet", "deal_no_meeting", "quiet_list", "email_waiting", "guest_missed", "lead_waiting"];

/** From the box: what it couldn't find in the words, or only assumed. */
export function StillOpen({ open }: { open: readonly string[] }) {
  return open.length === 0 ? null : <div className="fixed still-open" role="status"><strong>Check before you turn it on</strong><ul>{open.map((one) => <li key={one}>{one}</li>)}</ul></div>;
}

export function Asked({ one, i, about, places, onChange, onRemove }: { one: DraftCondition; i: number; about: readonly About[]; places: Places; onChange: (next: DraftCondition) => void; onRemove: () => void }) {
  const { body: { lists, currency } } = usePage();
  const plain = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
  const named = (rows: readonly { id: string; name: string }[]) => rows.map(({ id, name }) => ({ value: id, label: name }));
  const options = { stage: lists.stages.map(({ id, name, pipeline }) => ({ value: id, label: lists.pipelines.length > 1 ? `${name}, ${pipeline}` : name })), pipeline: named(lists.pipelines), owner: named(lists.owners), source: plain(places.sources), industry: plain(places.industries) };
  const choices = isOneOf(one.about) ? options[one.about] : [];
  const name = `only.${i}.is`;
  return (
    <div className="fields condition">
      <SelectField name={`only.${i}`} label={i === 0 ? "What" : "And"} value={one.about} options={about.map((value) => ({ value, label: value.startsWith("amount") ? `${ABOUT[value]}, in ${currency}` : ABOUT[value] }))} onChange={(next) => onChange({ ...one, about: next as About, is: "" })} />
      {isOneOf(one.about)
        ? <SelectField key={one.about} name={name} label="Is" value={one.is} options={[{ value: "", label: choices.length > 0 ? "Pick one" : "Your CRM has none" }, ...choices, ...(one.is && !choices.some(({ value }) => value === one.is) ? [{ value: one.is, label: "One that is gone" }] : [])]} onChange={(is) => onChange({ ...one, is })} />
        : <Field key={one.about} name={name} inputMode="numeric" label={one.about === "quiet" ? "Days" : "Amount"} defaultValue={one.is} onChange={(event) => onChange({ ...one, is: event.target.value })} />}
      <Button kind="quiet" label={`Remove condition ${i + 1}`} onClick={onRemove}>Remove</Button>
    </div>
  );
}

function OneStep({ step, i, only, mayWait, when, places, onChange, onRemove }: { step: DraftStep; i: number; only: boolean; mayWait: boolean; when: When; places: Places; onChange: (next: DraftStep) => void; onRemove: () => void }) {
  const [isWriting, setWriting] = useState(step.text !== textFor(when, step.names));
  const { does } = EVENTS[when];
  const at = `steps.${i}`;
  return (
    <div className="step stack">
      <div className="fields">
        {mayWait && <SelectField name={`${at}.waits`} label="At what time" value={step.waits ? "later" : "now"} options={[{ value: "now", label: "Right away" }, { value: "later", label: "Later, if it's still true" }]} onChange={(next) => onChange({ ...step, waits: next === "later" })} />}
        {mayWait && step.waits && <Field name={`${at}.after`} inputMode="numeric" label="Days later" defaultValue={step.after} onChange={(event) => onChange({ ...step, after: event.target.value })} />}
        <SelectField name={`${at}.do`} label={i === 0 ? "Do this" : "And this"} value={step.do} options={does.map((value) => ({ value, label: DOES[value] }))} onChange={(next) => onChange({ ...step, do: next as Step["do"] })} />
        {step.do === "note" && <WhereField name={`${at}.to`} places={places} owner={hasOwner(when)} value={step.to} onChange={(to) => onChange({ ...step, to })} />}
      </div>
      {step.do === "note" && canName(when) && (
        <CheckField name={`${at}.names`} label={when === "lead_waiting" ? "Name the company" : "Name the deal and the company"} checked={step.names} hint={`Off until you turn it on. ${whoSees(step.to)}`}
          onChange={(names) => onChange({ ...step, names, ...(step.text === textFor(when, step.names) && { text: textFor(when, names) }) })} />
      )}
      {step.do === "note" && isWriting && <TextAreaField key={String(step.names)} name={`${at}.text`} label="What it says" rows={3} maxLength={600} defaultValue={step.text} hint={`Groundroot fills in ${BLANKS.map((one) => `{${one}}`).join(", ")}.${step.names || !canName(when) ? "" : " Without names, {deal} becomes “a deal” and {company} “a company”."}`} onChange={(event) => onChange({ ...step, text: event.target.value })} />}
      <div className="actions">
        {step.do === "note" && !isWriting && <Button kind="quiet" label={`Change the wording of step ${i + 1}`} onClick={() => setWriting(true)}>Change the wording</Button>}
        {!only && <Button kind="quiet" label={`Remove this step, number ${i + 1}`} onClick={onRemove}>Remove this step</Button>}
      </div>
    </div>
  );
}
