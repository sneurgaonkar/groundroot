// New leads that nobody owns: who could take each, which rule says so, and the
// rules. It only suggests. Whoever agrees sets the owner in the CRM.
import { useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form } from "../../web/form.tsx";
import { day, plural } from "../../web/format.ts";
import { Button, Confirm, Dialog, Empty, Load, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Initial } from "../accounts/initial.tsx";

type View = Returns<"newLeads">;
type Lead = View["leads"][number];
type Rule = View["rules"][number];
const list = (words: readonly string[], type: "conjunction" | "disjunction" = "conjunction") => new Intl.ListFormat("en-US", { type }).format(words);

export function NewLeads({ came }: { came: View | null }) {
  const loaded = useLoad("newLeads", undefined, undefined, true, came);
  return <Load from={loaded} name="the new leads" rows={6}>{(view) => <div className="columns"><Leads view={view} /><Rules view={view} reload={loaded.reload} /></div>}</Load>;
}

function Leads({ view: { state, silent, leads, total } }: { view: View }) {
  const { isOwner } = useSignedIn();
  const canOpen = useCanOpen();
  const connect = isOwner && canOpen("connections") && <Link className="button main" to="/m/connections">Open Connections</Link>;
  if (state === "none") return <Empty icon="connections" title="No tool brings new leads yet" action={connect}>Connect your CRM, and the new leads that nobody owns show up here.</Empty>;
  if (state === "silent") {
    return (
      <Empty icon="crm" title="We can't tell which leads are free" action={connect}>
        {list(silent)} {silent.length > 1 ? "haven't" : "hasn't"} told us who owns a contact or a company. Maybe the key may not read it, or nobody has an owner there yet. It comes with the next sync once it is there.
      </Empty>
    );
  }
  return (
    <Section title={total === 0 ? "Without an owner" : `${plural(total, "new lead")} without an owner`} note={`From the last 30 days, the newest first.${total > leads.length ? ` The first ${leads.length} are shown.` : ""} If you agree with a suggestion, set the owner in your CRM. The lead leaves this list after the next sync.`}>
      {leads.length === 0 ? <p className="muted">Every new lead of the last 30 days has an owner.</p> : <ul className="inbox leads">{leads.map((lead) => <Row key={lead.id} lead={lead} />)}</ul>}
      {silent.length > 0 && <p className="muted">Leads from {list(silent)} aren't here, because we don't know who owns them.</p>}
    </Section>
  );
}

function Row({ lead: { day: on, channel, person, company, suggestion } }: { lead: Lead }) {
  const canOpen = useCanOpen();
  const name = person ?? company?.name ?? "A new contact";
  return (
    <li>
      <Initial of={company?.name ?? name} />
      <div className="inbox-text">
        <span className="row-title">{name}</span>
        <span className="muted">{person && company && <>{canOpen("accounts") ? <Link to={`/m/accounts?${new URLSearchParams({ company: company.id })}`}>{company.name}</Link> : company.name} · </>}Came in {day(on)}{channel && `, through ${channel}`}</span>
      </div>
      <div className="inbox-text suggestion">
        {suggestion ? <><span><span className="muted">Could go to</span> <strong>{suggestion.owner}</strong></span><span className="muted">{suggestion.rule ? <>Rule: {suggestion.rule.name}{suggestion.turns && ", taking turns"}</> : "Owns the company"}</span></> : <span className="muted">No rule fits</span>}
      </div>
    </li>
  );
}

const number = (value: number) => value.toLocaleString("en-US");
/** What a rule asks of a company, in words. */
export function asks(conditions: Rule["conditions"]): string {
  if (!conditions) return "This version can't read what it asks for, so it isn't used. Save it again to change that.";
  const { regions, segments, minEmployees: from, maxEmployees: to } = conditions;
  const size = from !== null && to !== null ? `${number(from)} to ${number(to)} staff` : from !== null ? `${number(from)} staff or more` : to !== null ? `${number(to)} staff or fewer` : null;
  return [regions.length > 0 && `In ${list(regions, "disjunction")}`, segments.length > 0 && list(segments, "disjunction"), size].filter(Boolean).join(" · ") || "Every lead";
}

function Rules({ view, reload }: { view: View; reload: () => Promise<void> }) {
  const { rules, canEdit, owners } = view;
  const { say } = useSignedIn();
  const [open, setOpen] = useState<{ rule: Rule | null } | null>(null);
  const [going, setGoing] = useState<Rule | null>(null);
  const up = async (at: number) => {
    const ids = rules.map(({ id }) => id);
    ids.splice(at - 1, 2, ids[at]!, ids[at - 1]!);
    await call("orderRoutingRules", { body: { ids } });
    say(`${rules[at]!.name} is now number ${at + 1}.`);
    await reload();
  };
  return (
    <Section title="Who could take a lead" note="From top to bottom. The first that fits is the suggestion.">
      <ol className="routing">
        <li><span className="row-title">The owner of the company</span><span className="muted">Always first, if your CRM names one who is still there.</span></li>
        {rules.map((rule, i) => (
          <li key={rule.id}>
            <span className="row-title">{rule.name} {!rule.enabled && <Tag>Off</Tag>}</span>
            <span className="muted">{asks(rule.conditions)}</span>
            <span>{rule.owners.length > 0 ? list(rule.owners) : "Nobody"}{rule.owners.length > 1 && <span className="muted">, taking turns</span>}</span>
            {rule.gone > 0 && <span className="muted">{plural(rule.gone, "person", "people")} in this rule left your CRM.{rule.owners.length === 0 && " It is skipped until you pick someone else."}</span>}
            {canEdit && (
              <div className="actions">
                <Button kind="quiet" label={`Change ${rule.name}`} onClick={() => setOpen({ rule })}>Change</Button>
                {i > 0 && <Act name="Move up" about={rule.name} busy="Moving…" run={() => up(i)} />}
                <Button kind="quiet" label={`Delete ${rule.name}`} onClick={() => setGoing(rule)}>Delete</Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {rules.length === 0 && <p className="muted">There are no other rules yet, so a lead from a new company gets no suggestion.</p>}
      {canEdit ? (owners.length > 0 ? <div><Button onClick={() => setOpen({ rule: null })}>Add a rule</Button></div> : <p className="muted">Your CRM hasn't sent the names of its owners yet, so there is nobody to pick. They come with the next sync, if the key may read them.</p>) : <p className="muted">Owners and editors can change these.</p>}
      <details>
        <summary>How taking turns works</summary>
        <ul className="notes">
          <li>Each lead has its own fixed draw among the people of the rule, so it keeps its suggestion however often you look. Over many leads, each person gets about the same number. It isn't strictly one after the other.</li>
          <li>Leads from one company all go to the same person.</li>
          <li>If someone leaves your CRM, only their leads go to someone else.</li>
          <li>A region, a size or a kind of company that your CRM doesn't say fits no rule that asks for it.</li>
          <li>Nothing is changed in your CRM. Owners and editors can add a note for your team's chat under Clean-up, Automations.</li>
        </ul>
      </details>
      {open && <RuleDialog rule={open.rule} view={view} reload={reload} onClose={() => setOpen(null)} />}
      {going && <Confirm title={`Delete the rule ${going.name}?`} yes="Delete it" busyLabel="Deleting…" danger onClose={() => setGoing(null)} onYes={async () => { await call("removeRoutingRule", { params: { id: going.id } }); say(`${going.name} is deleted.`); await reload(); }}><p>Leads that it fits go to the next rule. Nothing changes in your CRM.</p></Confirm>}
    </Section>
  );
}

const MOST_NAMED = 6;
const known = (values: readonly string[]) => (values.length > 0 ? `In your CRM: ${values.slice(0, MOST_NAMED).join(", ")}${values.length > MOST_NAMED ? " and more" : ""}. ` : "Your CRM doesn't say this for any company yet. ");
function RuleDialog({ rule, view: { owners, regions, segments }, reload, onClose }: { rule: Rule | null; view: View; reload: () => Promise<void>; onClose: () => void }) {
  const { say } = useSignedIn();
  // The same for every try, so that pressing twice adds one rule.
  const [id] = useState(() => rule?.id ?? crypto.randomUUID().replaceAll("-", ""));
  const save = async (read: (name: string) => string) => {
    const words = (name: string) => read(name).split(",").map((one) => one.trim()).filter(Boolean);
    const size = (name: string) => { const typed = read(name).trim().replaceAll(",", ""); if (typed !== "" && !/^\d{1,8}$/.test(typed)) throw checkFields({ [name]: "Enter a whole number, or leave it empty." }); return typed === "" ? null : Number(typed); };
    const body = { name: read("name"), enabled: read("enabled") === "yes", regions: words("regions"), segments: words("segments"), minEmployees: size("minEmployees"), maxEmployees: size("maxEmployees"), ownerIds: owners.filter((one) => read(`owner-${one.id}`) === "yes").map((one) => one.id) };
    if (body.ownerIds.length === 0) throw checkFields({ [`owner-${owners[0]!.id}`]: "Pick at least one person." });
    await call("saveRoutingRule", { params: { id }, body });
    say("Saved. The suggestions follow it.");
    await reload();
    onClose();
  };
  const set = rule?.conditions;
  return (
    <Dialog title={rule ? `Change ${rule.name}` : "Add a rule"} onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={save}>
        <Field name="name" label="Name" defaultValue={rule?.name ?? ""} maxLength={80} autoComplete="off" hint="Such as the West, or large groups." />
        <Field name="regions" label="Region" defaultValue={set?.regions.join(", ") ?? ""} autoComplete="off" hint={`${known(regions)}Put a comma between two. Empty means any.`} />
        <Field name="segments" label="Industry or kind of company" defaultValue={set?.segments.join(", ") ?? ""} autoComplete="off" hint={`${known(segments)}Put a comma between two. Empty means any.`} />
        <Field name="minEmployees" label="Staff, at least" inputMode="numeric" defaultValue={set?.minEmployees ?? ""} autoComplete="off" />
        <Field name="maxEmployees" label="Staff, at most" inputMode="numeric" defaultValue={set?.maxEmployees ?? ""} autoComplete="off" />
        <fieldset className="field">
          <legend>Who gets these leads</legend>
          <p className="hint">Pick one person, or several who take turns.</p>
          <div className="checks">{owners.map((one) => <CheckField key={one.id} name={`owner-${one.id}`} label={one.name} checked={rule?.ownerIds.includes(one.id) ?? false} />)}</div>
        </fieldset>
        <CheckField name="enabled" label="Use this rule" checked={rule?.enabled ?? true} />
      </Form>
    </Dialog>
  );
}
