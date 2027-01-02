// Who is involved in each deal, by what they do, and who is missing. A role is
// said by a person, by the CRM, or guessed from the job title, and the line
// says which.
import { useState } from "react";
import { Link } from "react-router";
import type { DealRole } from "../../core/api/accounts.ts";
import type { Returns } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Form, SelectField } from "../../web/form.tsx";
import { plural } from "../../web/format.ts";
import { Button, Dialog, Section, Tag } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { NO_ROLE, peopleOnDeal, ROLES } from "./words.ts";

type View = Returns<"account">["involved"];
type Deal = View["deals"][number];
type Someone = NonNullable<Deal["people"]>[number];
type At = (id: string) => { id: string; tabIndex: number; className: string | undefined };
const NO_NAME = "A contact without a name";
const ROLE_OPTIONS = (Object.entries(ROLES) as [DealRole, (typeof ROLES)[DealRole]][]).map(([value, { title, hint }]) => ({ value, label: `${title}: ${hint}` }));

export function Involved({ view, at, canSet, reload }: { view: View; at: At; canSet: boolean; reload: () => Promise<void> }) {
  const canOpen = useCanOpen();
  const [open, setOpen] = useState<{ deal: Deal; person: Someone | null } | null>(null);
  if (view.deals.length === 0) return null;
  return (
    <Section title="Who is involved" note="Contacts on the deal, by what they do in it.">
      {view.deals.map((deal) => (
        <div key={deal.id} {...at(`involved-${deal.id}`)} className={["involved", at(`involved-${deal.id}`).className].filter(Boolean).join(" ")}>
          {view.deals.length > 1 && <h3>{deal.name}</h3>}
          <p>{deal.count === 1 ? <strong>{peopleOnDeal(1)}</strong> : peopleOnDeal(deal.count)}</p>
          {deal.roles.length > 0 && (
            <dl className="roles">
              {deal.roles.map(({ role, count }) => (
                <div key={role ?? "none"}>
                  <dt>{role ? ROLES[role].title : NO_ROLE}</dt>
                  <dd>{deal.people === null ? plural(count, "contact") : (
                    <ul>{deal.people.filter((one) => one.role === role).map((one) => (
                      <li key={one.id}>
                        <div><span className="row-title">{one.name ?? NO_NAME}</span><span className="muted under">{[one.title, one.crmRole && `“${one.crmRole}” in your CRM`, one.talked === false && "no talk with them yet that we can see"].filter(Boolean).join(" · ")}</span></div>
                        <div className="row-aside">{one.from === "guess" && <Tag>A guess from the title</Tag>}{canSet && <Button kind="quiet" label={`Change what ${one.name ?? NO_NAME} does`} onClick={() => setOpen({ deal, person: one })}>Change</Button>}</div>
                      </li>
                    ))}</ul>
                  )}</dd>
                </div>
              ))}
            </dl>
          )}
          {deal.missing.length > 0 && (
            <ul className="notes">
              {deal.missing.map(({ role, why, persona }) => (
                <li key={role}>{why === "nobody" ? `Nobody on this deal ${ROLES[role].does} yet, as far as we know.` : `Nobody has talked yet to whoever ${ROLES[role].does}, as far as we can see.`} <span className="muted">Brain says: {canOpen("brain") ? <Link to={`/m/brain?${new URLSearchParams({ fact: persona.key })}`}>{persona.statement}</Link> : persona.statement}</span></li>
              ))}
            </ul>
          )}
          {canSet && (view.contacts?.length ?? 0) > 0 && <div><Button label={`Add a contact to ${deal.name}`} onClick={() => setOpen({ deal, person: null })}>Add a contact</Button></div>}
        </div>
      ))}
      {!view.personas && <p className="muted">Brain doesn't say yet who decides, pays, uses or checks at your customers, so we can't say who is missing. {canOpen("brain") && <Link to="/m/brain">Add the people you sell to in Brain</Link>}</p>}
      {open && <RoleDialog {...open} contacts={view.contacts ?? []} reload={reload} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function RoleDialog({ deal, person, contacts, reload, onClose }: { deal: Deal; person: Someone | null; contacts: NonNullable<View["contacts"]>; reload: () => Promise<void>; onClose: () => void }) {
  const { say } = useSignedIn();
  const others = contacts.filter(({ id }) => !deal.people?.some((one) => one.id === id));
  const name = person?.name ?? NO_NAME;
  const said = person?.from === "person";
  if (!person && others.length === 0) return <Dialog title="Add a contact" onClose={onClose}><p>Everyone at this company who is in your CRM is on the deal already. Add a new person in your CRM, and they show up here after the next sync.</p><div className="actions"><Button onClick={onClose}>Close</Button></div></Dialog>;
  return (
    <Dialog title={person ? `What does ${name} do in this deal?` : "Add a contact"} onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        await call("setDealRole", { params: { id: deal.id }, body: { personId: person?.id ?? read("person"), role: (read("role") || null) as DealRole | null } });
        await reload();
        say("Saved. Nothing changed in your CRM.");
        onClose();
      }}>
        {!person && <SelectField name="person" label="Who" value={others[0]!.id} options={others.map((one) => ({ value: one.id, label: [one.name ?? NO_NAME, one.title].filter(Boolean).join(", ") }))} hint="Only people who are in your CRM." />}
        <SelectField name="role" label="What they do" value={person?.role ?? "uses"} hint={person?.from === "guess" ? "This is our guess from the job title. Save it if it's right." : undefined}
          options={[...ROLE_OPTIONS, ...(said ? [{ value: "", label: "Take back what was said here" }] : [])]} />
      </Form>
    </Dialog>
  );
}
