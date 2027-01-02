// Which fields of the company's own come in from its CRM, and what each is for.
import { useState } from "react";
import { AUTO, FIELD_USES, NO_FIELD, type CrmFields, type FieldUse } from "../../core/api/syncing.ts";
import { API } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { CheckField, Form, SelectField } from "../../web/form.tsx";
import { plural } from "../../web/format.ts";
import { Dialog, LateNote, Load, Skeleton } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import type { ToolShown } from "./output.ts";

const USE: Record<FieldUse, { label: string; hint: string }> = {
  region: { label: "Region of a company", hint: "For lists by region or territory." },
  contractStart: { label: "Start of the contract", hint: "A company without a date shows as missing. Groundroot never guesses one." },
  renewal: { label: "Renewal date", hint: "A company without a date shows as missing. Groundroot never guesses one." },
  lostReason: { label: "Why a deal was lost", hint: "In your CRM's own words." },
  wonReason: { label: "Why a deal was won", hint: "In your CRM's own words." },
};
const HOLDS: Record<CrmFields["deals"][number]["type"], string> = { text: "text", choice: "list", number: "number", yesno: "yes or no", date: "date" };
const OBJECTS = [["companies", "Companies"], ["deals", "Deals"]] as const;
const MOST = 20;
/** A CRM can have hundreds. More than this, and a person has to type a few letters. */
const SHOWN = 60;

type Props = { tool: ToolShown; onClose: () => void; refresh: () => Promise<void> };
export function PickFields(props: Props) {
  const { tool, onClose } = props;
  const from = useLoad("crmFields", { params: { id: tool.connection!.id } });
  return (
    <Dialog title={`Fields from ${tool.title}`} onClose={onClose}>
      {/* Never from what was kept: someone may have picked others meanwhile, and saving would undo it. */}
      {from.busy && !from.failure ? <Skeleton name={`the fields in ${tool.title}`} /> : <Load from={from} name={`the fields in ${tool.title}`}>{(fields) => <Pick {...props} fields={fields} />}</Load>}
    </Dialog>
  );
}

function Pick({ tool, onClose, refresh, fields }: Props & { fields: CrmFields }) {
  const { say } = useSignedIn();
  const [uses, setUses] = useState<Record<string, string>>(() => Object.fromEntries(fields.uses.map(({ use, picked }) => [use, picked])));
  const [extra, setExtra] = useState(() => ({ companies: new Set(fields.picked.companies), deals: new Set(fields.picked.deals) }));
  const [search, setSearch] = useState("");
  const count = extra.companies.size + extra.deals.size;
  const looked = search.trim().toLowerCase();
  const change = (object: "companies" | "deals", name: string, on: boolean) => setExtra((old) => { const next = new Set(old[object]); if (on) next.add(name); else next.delete(name); return { ...old, [object]: next }; });
  const inUse = (object: "companies" | "deals", name: string) => extra[object].has(name) || fields.uses.some(({ use, of }) => of === object && uses[use] === name);
  const doubtful = OBJECTS.flatMap(([object]) => fields[object].filter((one) => one.warning && inUse(object, one.name)));
  const lost = OBJECTS.flatMap(([object]) => [...extra[object]].filter((name) => !fields[object].some((one) => one.name === name)).map((name) => [object, name] as const));
  const secret = doubtful.some(({ warning }) => warning === "secret");
  return (
    <div className="stack">
      <p>Pick what Groundroot copies from the fields that your company made in {tool.title}. It only reads them, and never changes one.</p>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        await call("saveCrmFields", { params: { id: tool.connection!.id }, body: API.saveCrmFields.body.parse({ uses, companies: [...extra.companies].filter((name) => !lost.some(([of, one]) => of === "companies" && one === name)), deals: [...extra.deals].filter((name) => !lost.some(([of, one]) => of === "deals" && one === name)), sure: read("sure") === "yes" }) });
        await refresh();
        say("Saved. The fields come in with the update that just started.");
        onClose();
      }}>
        <fieldset className="field">
          <legend>Which field holds this?</legend>
          <div className="stack">
            {FIELD_USES.flatMap((use) => fields.uses.filter((one) => one.use === use)).map(({ use, of, auto, picked, fitsTypes }) => {
              const fits = fields[of].filter(({ type }) => fitsTypes.includes(type));
              return (
                <SelectField key={use} name={use} label={USE[use].label} hint={USE[use].hint} value={picked} onChange={(value) => setUses((old) => ({ ...old, [use]: value }))} options={[
                  ...(auto === null ? [] : [{ value: AUTO, label: `${auto} (standard)` }]), { value: NO_FIELD, label: "No field" },
                  ...(picked !== AUTO && picked !== NO_FIELD && !fits.some(({ name }) => name === picked) ? [{ value: picked, label: `${picked} (not in ${tool.title} any more)` }] : []),
                  ...fits.map(({ name, label }) => ({ value: name, label: label === name ? label : `${label} (${name})` })),
                ]} />
              );
            })}
          </div>
        </fieldset>
        <fieldset className="field" aria-describedby="own-fields-about">
          <legend>More fields, for filters, lists and conditions</legend>
          <p id="own-fields-about" className="hint">Up to {MOST}. What you untick is deleted here and stays in {tool.title}. Longer text is cut after 200 characters.</p>
          <div className="field">
            <label htmlFor="own-fields-search">Find a field</label>
            <input id="own-fields-search" type="search" value={search} onChange={({ target }) => setSearch(target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
          </div>
          <p role="status" className="muted">{count} of {MOST} picked</p>
          {OBJECTS.map(([object, title]) => {
            const found = fields[object].filter(({ name, label }) => `${label} ${name}`.toLowerCase().includes(looked)).sort((a, b) => Number(extra[object].has(b.name) && !looked) - Number(extra[object].has(a.name) && !looked));
            return (
              <div key={object} role="group" aria-label={title} className="stack">
                <h3>{title}</h3>
                {fields[object].length === 0 ? <p className="muted">{tool.title} has no field of yours here that Groundroot can copy.</p> : found.length === 0 ? <p className="muted">No field matches “{search.trim()}”.</p> : (
                  <div className="checks">{found.slice(0, SHOWN).map(({ name, label, type, warning }) => (
                    <label key={name} className="check"><input type="checkbox" name={`${object}:${name}`} checked={extra[object].has(name)} disabled={!extra[object].has(name) && count >= MOST} onChange={({ target }) => change(object, name, target.checked)} />
                      <span>{label} <span className="muted">{HOLDS[type]}{warning === "secret" ? ", looks secret" : warning ? ", looks private" : ""}</span></span>
                    </label>
                  ))}</div>
                )}
                {found.length > SHOWN && <p className="muted">{plural(found.length - SHOWN, "more field")}. Type a part of the name to find it.</p>}
              </div>
            );
          })}
        </fieldset>
        {lost.length > 0 && <LateNote title="Some fields are gone.">{lost.map(([, name]) => name).join(", ")} can't be read in {tool.title} any more. If you save, {lost.length === 1 ? "it is" : "they are"} no longer asked for.</LateNote>}
        {doubtful.length > 0 && (
          <LateNote title={secret ? "This looks like a secret." : "This looks private."}>
            {doubtful.map(({ label }) => label).join(", ")}: by {doubtful.length === 1 ? "its name, this field" : "their names, these fields"} may hold {secret ? "a password, a key or the like" : "something about a person"}. Everyone who signs in to Groundroot could see it, and it would be in exports and backups.
            <CheckField name="sure" label="Copy it all the same" checked={false} />
          </LateNote>
        )}
      </Form>
    </div>
  );
}
