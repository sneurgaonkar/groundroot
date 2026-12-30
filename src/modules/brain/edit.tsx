// The form for one fact. Facts that numbers are counted by get their own small
// form, and every other detail is a name and a value.
import { useState } from "react";
import type { z } from "zod";
import { checkValue, type FactValue, isSoldByUse } from "../../brain/values.ts";
import type { saveFactBody } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, type Option, SelectField, TextAreaField } from "../../web/form.tsx";
import { words } from "../../web/format.ts";
import { Button, Dialog, LateNote } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { alwaysPublic, CARD_LISTS, isPlaybookType } from "../../brain/playbook.ts";
import { PlanFields, readPlan } from "./plan-form.tsx";
import { PlaybookFields, readPlaybook } from "./playbook-form.tsx";
import { useBrain } from "./shared.tsx";
import { DEFINITIONS, LABELS, type Fact, type FactType, fromRows, keyFrom, nameOf, type Row, toRows, TYPE_ORDER, TYPES } from "./words.ts";

const OTHER = "other";
/** A price can have any details, or those that the calculator can follow. */
type Priced = "free" | "use";
/** What the sentence is for, where "the fact" doesn't say enough. */
const STATEMENT: Partial<Record<FactType, { label: string; hint: string }>> = {
  feature: { label: "What the customer sees", hint: "In a sentence, without saying when it comes." },
  buyer_question: { label: "Notes for your team", hint: "What is true, and what to look out for. Buyers get only the line below." },
  message_rule: { label: "The rule, in a sentence", hint: "Such as a part of your story, a word you use, or what you haven't decided." },
};
type Read = (name: string) => string;
const lines = (text: string) => text.split(/[\n,]/).map((line) => line.trim()).filter(Boolean);

function ValueForm({ of, value, rows, setRows, priced, currency }: { of: string; value: FactValue | null; rows: Row[]; setRows: (rows: Row[]) => void; priced: Priced; currency: string }) {
  if (of === "definition.lead") {
    return <SelectField name="value" label="Contacts that someone imported" value={value?.leave_out === "nothing" ? "nothing" : "imports"} options={[{ value: "imports", label: "Leave them out" }, { value: "nothing", label: "Count them as leads" }]} hint="A long list imported in one day would look like a great week." />;
  }
  if (of === "definition.brand_search_terms") {
    return <TextAreaField name="value" label="Words that mean someone searched for you" rows={4} defaultValue={Array.isArray(value?.contains) ? value.contains.join("\n") : ""} hint="One on each line, such as your company's name and how people misspell it." />;
  }
  if (of in DEFINITIONS) {
    const stage = { "definition.qualified_lead": "Sales qualified", "definition.won": "Closed won", "definition.lost": "Closed lost" }[of];
    return <p className="fixed"><strong>Counted from your CRM</strong><span>Stage: {stage}. This is the only stage Groundroot can count for this.</span></p>;
  }
  if (of.startsWith("target.")) {
    const money = value?.cents_per_month;
    return (
      <>
        <SelectField name="unit" label="What the target counts" value={typeof money === "number" ? "dollars" : "count"} options={[{ value: "count", label: "A number, such as leads" }, { value: "dollars", label: "Dollars" }]} />
        <Field name="value" label="Target for each month" inputMode="decimal" autoComplete="off" defaultValue={typeof money === "number" ? money / 100 : typeof value?.per_month === "number" ? value.per_month : ""} />
      </>
    );
  }
  if (isPlaybookType(of.split(".")[0]!)) return <PlaybookFields of={of} value={value} />;
  if (priced === "use") return <PlanFields value={value} currency={currency} />;
  const change = (at: number, more: Partial<Row>) => setRows(rows.map((row, i) => (i === at ? { ...row, ...more } : row)));
  return (
    <fieldset className="group">
      <legend>Details <span className="muted">(optional)</span></legend>
      {rows.map((row, i) => {
        const name = row.name === "cents" ? "Amount" : LABELS[row.name] ?? words(row.name.replace(/^cents_/, ""));
        const text = { value: row.text, name: `text-${i}`, onChange: (event: { target: { value: string } }) => change(i, { text: event.target.value }) };
        const remove = <Button kind="quiet" label={`Remove ${row.was === "new" ? row.name || "this detail" : name}`} onClick={() => setRows(rows.filter((_, at) => at !== i))}>Remove</Button>;
        // Rows have no ids of their own. Their place is enough, because each field holds what the row holds.
        return row.was === "new" ? (
          <div key={i} className="typed">
            <Field name={`name-${i}`} label="Name" value={row.name} autoComplete="off" onChange={(event) => change(i, { name: event.target.value })} />
            <Field {...text} label="What it is" autoComplete="off" hint={'Start an amount of money with "$".'} />
            {remove}
          </div>
        ) : (
          <div key={i} className="typed one">
            {row.was === "list" ? <TextAreaField {...text} label={name} hint="One on each line." />
              : <Field {...text} label={row.was === "cents" ? `${name} in dollars` : row.was === "yes_no" ? `${name}: yes or no` : name} autoComplete="off" inputMode={row.was === "text" || row.was === "yes_no" ? "text" : "decimal"} />}
            {remove}
          </div>
        );
      })}
      <div><Button onClick={() => setRows([...rows, { name: "", text: "", was: "new" }])}>Add a detail</Button></div>
    </fieldset>
  );
}

/** What a new form of this kind starts with. A competitor's card gets its lists, and an empty one is left out when it's saved. */
const firstRows = (type: FactType, value: FactValue | null): Row[] => [
  ...toRows(value), ...(type === "price" && value === null ? [{ name: "cents", text: "", was: "cents" as const }] : []),
  ...(type === "competitor" ? CARD_LISTS.filter((name) => value?.[name] === undefined).map((name) => ({ name, text: "", was: "list" as const })) : []),
];

function readValue(of: string, from: FactValue | null, rows: Row[], read: Read, currency: string): FactValue | null {
  if (of.startsWith("price.") && read("priced") === "use") return readPlan(read, currency);
  let value: FactValue | null;
  if (of === "definition.lead") value = { crm_field: "createdate", leave_out: read("value") };
  else if (of === "definition.qualified_lead") value = { crm_field: "lifecycle_stage", equals: "sales_qualified" };
  else if (of === "definition.won" || of === "definition.lost") value = { crm_field: "deal_stage", equals: of.endsWith("won") ? "Closed won" : "Closed lost" };
  else if (of === "definition.brand_search_terms") value = { contains: lines(read("value")) };
  else if (of.startsWith("target.")) {
    const typed = read("value").trim().replace(/^\$\s*/, "").replaceAll(",", "");
    const amount = /^\d+(\.\d+)?$/.test(typed) ? Number(typed) : null;
    if (amount === null) throw checkFields({ value: "Enter a number, such as 45 or 1,200." });
    value = read("unit") === "dollars" ? { cents_per_month: Math.round(amount * 100) } : { per_month: amount };
  } else if (isPlaybookType(of.split(".")[0]!)) return readPlaybook(of, from, read);
  else {
    const made = fromRows(rows);
    if ("problem" in made) throw checkFields({ [`${made.field}-${made.row}`]: made.problem });
    return made.value;
  }
  const checked = checkValue(of, value);
  if ("problem" in checked) throw checkFields({ value: checked.problem });
  return checked.value;
}

type Save = z.output<typeof saveFactBody>;
/** A suggestion that someone wants to change first. `send` saves the fact and closes the suggestion in one go. */
export type Suggested = { next: { type: FactType; key: string; statement: string; value: FactValue | null }; send: (fact: Save) => Promise<unknown> };

/** Shows the fact that was opened, or an empty form. `suggest` fills in a name that a link asked for, and `suggested` the text and details. */
export function EditFact({ from, suggest, suggested, onClose }: { from: Fact | null; suggest?: string; suggested?: Suggested; onClose: () => void }) {
  const { body, done, reread } = useBrain();
  const next = suggested?.next;
  const asked = suggest?.split(".")[0] as FactType | undefined;
  const start = next ?? from, fixed = next?.key ?? from?.key;
  const [type, setType] = useState<FactType>(start?.type ?? (asked && asked in TYPES ? asked : "company"));
  const [definition, setDefinition] = useState(suggest && suggest in DEFINITIONS ? suggest : "definition.lead");
  const [rows, setRows] = useState<Row[]>(start ? (start.type === "competitor" ? firstRows(start.type, start.value) : toRows(isSoldByUse(start.value) ? null : start.value)) : firstRows(type, null));
  // The version this form builds on. It moves on only after the person has been shown a newer one.
  const [base, setBase] = useState<{ basedOn: string | null; seen: string | null }>({ basedOn: from?.id ?? null, seen: from?.newest ?? null });
  const [newer, setNewer] = useState<Fact | "retired" | null>(null);

  const { workspace } = useSignedIn();
  const [priced, setPriced] = useState<Priced>(isSoldByUse(start?.value) ? "use" : "free");
  const canPrice = type === "price" && (workspace.sellsByUsage || priced === "use" || isSoldByUse(start?.value));
  const known = type === "definition" && definition !== OTHER;
  const keyOf = (name: string) => (fixed ?? (known ? definition : keyFrom(type, name)));
  // The forms that numbers rely on depend only on the type, so the name isn't needed yet.
  const form = fixed ?? (known ? definition : `${type}.x`);
  const people: Option[] = [{ value: "", label: from ? "Nobody yet" : "Me, once I approve it" }, ...body.people.map((person) => ({ value: person.id, label: person.name }))];

  const save = async (read: Read) => {
    const key = keyOf(read("name"));
    if (key.endsWith(".")) throw checkFields({ name: "Give it a short name with letters or digits, such as Standard plan." });
    const approve = read("approve") === "yes";
    try {
      const fact: Save = { key, type, statement: read("statement"), value: readValue(key, start?.value ?? null, rows, read, workspace.currency), ownerId: read("ownerId") || null, reviewBy: read("reviewBy") || null, sayLine: read("sayLine") || null, ...(!alwaysPublic(type) && { audience: read("internal") === "yes" ? "internal" as const : "public" as const }), ...base, approve };
      await (suggested ? suggested.send(fact) : call("saveFact", { body: fact }));
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "fact_changed") {
        const now = await reread();
        const found = now && ([...now.drafts, ...now.facts].find((fact) => fact.key === key && fact.id === fact.newest) ?? null);
        if (now) {
          setNewer(found ?? "retired");
          setBase({ basedOn: found?.id ?? null, seen: found?.id ?? null });
        }
      }
      throw error;
    }
    await done(approve ? `Approved: ${nameOf(key)}.` : `Saved as a draft: ${nameOf(key)}. It counts once someone approves it.`);
    onClose();
  };

  return (
    <Dialog title={fixed ? `Edit ${nameOf(fixed)}` : "Add a fact"} onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onSubmit={save} onCancel={onClose}>
        {newer && (
          <LateNote title={newer === "retired" ? "This fact isn't in use any more" : "The newest version says"}>
            {newer === "retired" ? "Someone retired it. Saving puts your text in as a new one." : `“${newer.statement}”`}
          </LateNote>
        )}
        {!fixed && (
          <SelectField name="type" label="What it is about" value={type} options={TYPE_ORDER.map((one) => ({ value: one, label: `${TYPES[one].title}: ${TYPES[one].hint.toLowerCase()}` }))}
            onChange={(next) => { setType(next as FactType); setRows(firstRows(next as FactType, null)); }} />
        )}
        {!fixed && type === "definition" && <SelectField name="definition" label="What it defines" value={definition} options={[...Object.entries(DEFINITIONS).map(([value, label]) => ({ value, label })), { value: OTHER, label: "Something else" }]} onChange={setDefinition} />}
        {!fixed && !known && <Field name="name" label="Short name" autoComplete="off" maxLength={60} defaultValue={suggest && !(suggest in DEFINITIONS) ? nameOf(suggest) : ""} hint={type === "target" ? "Such as Leads or Won revenue." : "Such as Standard plan. You'll find the fact by it."} />}
        <TextAreaField name="statement" label={STATEMENT[type]?.label ?? "The fact, in a sentence"} hint={STATEMENT[type]?.hint} defaultValue={start?.statement} maxLength={2000} />
        {type !== "message_rule" && !alwaysPublic(type) && <TextAreaField name="sayLine" label={type === "buyer_question" ? "The line to say" : "The line to say (optional)"} rows={2} defaultValue={from?.sayLine ?? ""} maxLength={600} hint="Words for a buyer. Drafts and answers then use only this line, and the rest stays with your team." />}
        {canPrice && <SelectField name="priced" label="How it is priced" value={priced} options={[{ value: "free", label: "Some other way" }, { value: "use", label: "By use, with an allowance" }]} hint="The price calculator uses the plans that are priced by use." onChange={(next) => setPriced(next as Priced)} />}
        <div key={`${form} ${priced}`} className="stack"><ValueForm of={form} value={start?.value ?? null} rows={rows} setRows={setRows} priced={type === "price" ? priced : "free"} currency={workspace.currency} /></div>
        {!alwaysPublic(type) && <CheckField name="internal" label="Internal: for your team only" checked={from?.audience === "internal"} hint="It shows in the Brain and the Playbook, and never in a draft, an answer or an assistant." />}
        <SelectField name="ownerId" label="Who keeps it right" hint={type === "feature" ? "Only this person can say that the feature is Live." : undefined} value={from?.owner?.id ?? ""} options={people} />
        <Field name="reviewBy" type="date" label="Check it again by" defaultValue={from?.status === "draft" || (from?.reviewBy ?? "") > body.today ? from?.reviewBy ?? "" : ""} hint="Leave it empty for six months from the day it's approved." />
        <CheckField name="approve" label="I approve this" checked={false} hint="Without this it's saved as a draft, and the approved version stays in use." />
      </Form>
    </Dialog>
  );
}
