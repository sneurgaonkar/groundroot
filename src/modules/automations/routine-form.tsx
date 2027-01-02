// A routine: its instruction, when it runs, what it may look at and where the
// result goes. The sentence above says all of it, as for a rule.
import { useState } from "react";
import { READ_WORDS, routineSentence } from "../../automations/routine-words.ts";
import { MOVED, PICK, WEEKDAYS, WHEN_GROUPS } from "../../automations/words.ts";
import { BY_ADDRESS, canAsk, EVENTS, hasOwner, MOST_CONDITIONS, MOVES, type Move, type Place } from "../../core/api/automations.ts";
import { EVENT_WHENS, isEvent, LIMIT, MOST_INSTRUCTION, READS, type Read, type Routine, type RoutineWhen } from "../../core/api/routines.ts";
import { clockWords } from "../../core/dates.ts";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { Button, Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";
import { Asked, CLOCKS, NEEDS_CONTACT, StillOpen } from "./builder.tsx";
import { asConditions, nextKey, placeFor, toConditions, whole, wrongConditions, type DraftCondition } from "./draft.ts";
import { useNames, usePage } from "./shared.tsx";
import { WhereField, whoSees, type Places } from "./where.tsx";

type Props = { id: string | null; routine: Routine; isNew: boolean; /** Someone else made it. */ isTheirs: boolean; open?: readonly string[]; onClose: () => void };
export function RoutineForm(props: Props) {
  const places = useLoad("automationPlaces");
  return <Load from={places} name="the routine" rows={6}>{(list) => <Write {...props} places={list} />}</Load>;
}

type Draft = { title: string; instruction: string; when: RoutineWhen; days: string; move: Move; weekdays: number[]; clock: string; tool: string; only: DraftCondition[]; reads: Read[]; stays: boolean; to: Place; names: boolean; limit: string; anytime: boolean };
const toDraft = (one: Routine, places: Places, isNew: boolean): Draft => ({
  title: one.title, instruction: one.instruction, when: one.when, days: String(one.days ?? 14), move: one.move ?? "any", weekdays: one.at?.weekdays ?? [1], clock: one.at?.clock ?? "09:00", tool: one.tool ?? "", only: toConditions(one.only),
  reads: one.reads, stays: one.to.to === "draft", to: one.to.to === "draft" ? BY_ADDRESS : isNew ? placeFor(one.to, places) : one.to, names: one.names, limit: one.limit.toFixed(2), anytime: one.anytime,
});
const dollars = (typed: string) => (/^\$?\d{1,3}(\.\d{1,2})?$/.test(typed.trim()) ? Number(typed.trim().replace("$", "")) : NaN);
const asRoutine = ({ when, stays, to, ...one }: Draft): Routine => ({
  title: one.title.trim(), instruction: one.instruction.trim(), when, reads: one.reads, names: !stays && one.names, limit: dollars(one.limit) || 0, anytime: one.anytime,
  days: isEvent(when) && EVENTS[when].days !== null ? whole(one.days) || 0 : null, move: when === "deal_moved" ? one.move : null, at: when === "set_time" ? { weekdays: one.weekdays, clock: one.clock } : null, tool: when === "after_sync" && one.tool ? one.tool : null,
  only: asConditions(one.only), to: stays ? { to: "draft" } : to,
});
/** The finished one. Throws with a mark at each field that isn't ready. */
function finished(draft: Draft): Routine {
  const one = asRoutine(draft), wrong = wrongConditions(draft.only);
  if (one.instruction.length < 10) wrong.instruction = "Write what it should find out and say.";
  if (one.days !== null && !(one.days >= 1)) wrong.days = "Enter a number of days, such as 14.";
  if (one.at?.weekdays.length === 0) wrong.weekdays = "Pick a day.";
  if (one.reads.length === 0) wrong.reads = "Tick at least one thing it may look at.";
  if (one.to.to === "person" && !one.to.id) wrong.to = "Pick someone.";
  if (!(one.limit >= LIMIT.min && one.limit <= LIMIT.max)) wrong.limit = "Enter an amount from 0.05 to 20, such as 0.50.";
  if (!one.title) wrong.title = "Give it a name.";
  if (Object.keys(wrong).length > 0) throw checkFields(wrong);
  return one;
}

function Write({ id, routine, isNew, isTheirs, open = [], places, onClose }: Props & { places: Places }) {
  const { done, body: { contact, lists } } = usePage();
  const names = useNames();
  const [draft, setDraft] = useState(() => toDraft(routine, places, isNew));
  const [marks, setMarks] = useState<Record<string, string>>({});
  const change = (part: Partial<Draft>) => setDraft((old) => ({ ...old, ...part }));
  const { when } = draft, event = isEvent(when) ? when : null;
  const flip = <T,>(list: readonly T[], one: T, on: boolean) => (on ? [...list, one] : list.filter((other) => other !== one));
  return (
    <>
      <p className="lead automation-says" aria-live="polite">{routineSentence(asRoutine(draft), names)}</p>
      <StillOpen open={open} />
      {isTheirs && <p className="fixed">Someone else made this one. Once you save it, it is yours: it reads what your role may see, and only you can run it by hand.</p>}
      <div className="builder">
        <Form submit={id ? "Save" : "Save, switched off"} busyLabel="Saving…" onCancel={onClose} onSubmit={async () => {
          setMarks({});
          let body: Routine;
          try { body = finished(draft); } catch (error) { setMarks((error as { fields?: Record<string, string> }).fields ?? {}); throw error; }
          if (id) await call("changeRoutine", { params: { id }, body }); else await call("addRoutine", { body });
          onClose();
          await done(id ? "Saved. The earlier version is kept." : "Saved. Run it once to see what it writes, then turn it on.");
        }}>
          <fieldset className="group stack">
            <legend>What it does</legend>
            <TextAreaField name="instruction" label="Instruction" rows={5} maxLength={MOST_INSTRUCTION} defaultValue={draft.instruction} hint="The AI follows these words each time, and nothing that stands in a call, an email or a deal can change them." onChange={(typed) => change({ instruction: typed.target.value })} />
          </fieldset>

          <fieldset className="group stack">
            <legend>When</legend>
            <div className="fields">
              <SelectField name="when" label="What starts it" value={when} groups={[{ label: "By itself", options: [{ value: "set_time", label: "At a set time" }, { value: "after_sync", label: "After a tool was read" }] }, ...WHEN_GROUPS.map(([label, whens]) => ({ label, options: whens.filter((value) => (EVENT_WHENS as readonly string[]).includes(value)).map((value) => ({ value, label: PICK[value].charAt(0).toUpperCase() + PICK[value].slice(1) })) }))]}
                onChange={(next) => setDraft((old) => { const to = next as RoutineWhen, now = isEvent(to) ? to : null; return { ...old, when: to, days: String((now && EVENTS[now].days) ?? old.days), only: now ? old.only.filter((one) => canAsk(now).includes(one.about)) : [], to: old.to.to === "owner" && !(now && hasOwner(now)) ? BY_ADDRESS : old.to }; })} />
              {when === "set_time" && <SelectField name="clock" label="At" value={draft.clock} options={CLOCKS.map((value) => ({ value, label: clockWords(value) }))} onChange={(clock) => change({ clock })} />}
              {when === "after_sync" && <SelectField name="tool" label="Which tool" value={draft.tool} options={[{ value: "", label: "Any of them" }, ...lists.tools.map(({ id: value, name }) => ({ value, label: name })), ...(draft.tool && !lists.tools.some((one) => one.id === draft.tool) ? [{ value: draft.tool, label: "One that isn't connected" }] : [])]} onChange={(tool) => change({ tool })} />}
              {event && EVENTS[event].days !== null && <Field key={`days-${when}`} name="days" inputMode="numeric" label="After how many days" defaultValue={draft.days} onChange={(typed) => change({ days: typed.target.value })} />}
              {when === "deal_moved" && <SelectField name="move" label="How it moves" value={draft.move} options={MOVES.map((value) => ({ value, label: MOVED[value].charAt(0).toUpperCase() + MOVED[value].slice(1) }))} onChange={(move) => change({ move: move as Move })} />}
            </div>
            {when === "set_time" && <fieldset className="field"><legend>On</legend><div className="checks days">{[1, 2, 3, 4, 5, 6, 0].map((day) => <CheckField key={day} name={`weekday-${day}`} label={WEEKDAYS[day]!} checked={draft.weekdays.includes(day)} onChange={(on) => change({ weekdays: flip(draft.weekdays, day, on) })} />)}</div>{marks.weekdays && <p className="field-error">{marks.weekdays}</p>}</fieldset>}
            {event && !contact && NEEDS_CONTACT.includes(event) && <p className="muted">Your CRM doesn't tell Groundroot about emails, calls and meetings yet, so this can't find anything.</p>}
          </fieldset>

          {event && EVENTS[event].about && <fieldset className="group stack">
            <legend>Only if</legend>
            {draft.only.length === 0 && <p className="muted">{EVENTS[event].about === "deal" ? "It runs for every deal." : "It runs for every new lead."}</p>}
            {draft.only.map((one, i) => <Asked key={one.key} one={one} i={i} about={canAsk(event)} places={places} onChange={(next) => change({ only: draft.only.map((other) => (other.key === one.key ? next : other)) })} onRemove={() => change({ only: draft.only.filter((other) => other.key !== one.key) })} />)}
            {draft.only.length < MOST_CONDITIONS && <div className="actions"><Button onClick={() => change({ only: [...draft.only, { key: nextKey(), about: EVENTS[event].about === "deal" ? "amount_from" : "source", is: "" }] })}>Add a condition</Button></div>}
          </fieldset>}

          <fieldset className="group stack">
            <legend>What it may look at</legend>
            <p className="muted">Nothing else, whatever the instruction says. It sees what your role may see.</p>
            {READS.map((read) => <CheckField key={read} name={`read-${read}`} label={READ_WORDS[read][0]} hint={`${READ_WORDS[read][1].charAt(0).toUpperCase()}${READ_WORDS[read][1].slice(1)}.`} checked={draft.reads.includes(read)} onChange={(on) => change({ reads: READS.filter((one) => (one === read ? on : draft.reads.includes(one))) })} />)}
            {marks.reads && <p className="field-error">{marks.reads}</p>}
          </fieldset>

          <fieldset className="group stack">
            <legend>Where the result goes</legend>
            <div className="fields">
              <SelectField name="stays" label="Result" value={draft.stays ? "here" : "note"} options={[{ value: "here", label: "Keep it here as a draft" }, { value: "note", label: "Send it as a note" }]} onChange={(next) => change({ stays: next === "here" })} />
              {!draft.stays && <WhereField key={event && hasOwner(event) ? "owner" : "none"} name="to" places={places} owner={event !== null && hasOwner(event)} value={draft.to} onChange={(to) => change({ to })} />}
            </div>
            {draft.stays ? <p className="muted">Owners and editors read it on this page, under "What it did".</p> : <>
              <CheckField name="names" label="Name companies, deals and people" checked={draft.names} hint={`Off until you turn it on. ${whoSees(draft.to)}`} onChange={(next) => change({ names: next })} />
              <CheckField name="anytime" label="Also send notes outside working hours" checked={draft.anytime} hint="Otherwise they wait for the next working day, Monday to Friday from 9 to 5." onChange={(anytime) => change({ anytime })} />
            </>}
          </fieldset>

          <fieldset className="group stack">
            <legend>Name and limit</legend>
            <div className="fields">
              <Field name="title" label="What it's called" defaultValue={draft.title} maxLength={80} hint="It stands above each note, so leave out customers' names." onChange={(typed) => change({ title: typed.target.value })} />
              <Field name="limit" inputMode="decimal" label="Most it may cost in a day, in USD" defaultValue={draft.limit} hint="One run costs about a cent. At the limit it stops until the next day, and this page says so." onChange={(typed) => change({ limit: typed.target.value })} />
            </div>
          </fieldset>
        </Form>
      </div>
    </>
  );
}
