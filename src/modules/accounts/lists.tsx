// Lists of companies to win: all lists, and one list with its lines, its
// totals by week, and companies like the ones you already won.
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField } from "../../web/form.tsx";
import { day, days, number, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, Dialog, Empty, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { AddCompanies } from "./list-add.tsx";
import { NewsSwitch } from "./news.tsx";
import { SimilarCompanies } from "./similar.tsx";

type All = Returns<"accountLists">;
type View = Returns<"accountList">;
const PATH = "/m/accounts/lists";
const list = (words: readonly string[], type: "conjunction" | "disjunction" = "disjunction") => new Intl.ListFormat("en-US", { type }).format(words);

export function Lists({ came }: { came: All | null }) {
  const [query] = useSearchParams();
  const one = query.get("list");
  return one ? <OneList key={one} id={one} /> : <AllLists came={came} />;
}

// --- All lists ---

function AllLists({ came }: { came: All | null }) {
  const loaded = useLoad("accountLists", undefined, undefined, true, came);
  return <Load from={loaded} name="the lists" rows={4}>{(view) => <Overview view={view} />}</Load>;
}

function Overview({ view }: { view: All }) {
  const { lists, canEdit } = view;
  const [making, setMaking] = useState(false);
  const make = canEdit && <Button kind="main" onClick={() => setMaking(true)}>New list</Button>;
  return (
    <>
      {lists.length === 0
        ? <Empty icon="accounts" title="No list yet" action={make}>A list holds the companies you want to win next, and shows how far you are with each. {!canEdit && "Owners and editors can make one."}</Empty>
        : (
          <Section title="Your lists" note="Companies you want to win, each list with someone who looks after it." aside={make}>
            <ul className="rows">
              {lists.map((one) => (
                <li key={one.id}>
                  <div className="row-main"><Link className="row-title" to={`${PATH}?${new URLSearchParams({ list: one.id })}`}>{one.name}</Link><span className="muted">{one.owner ? `${one.owner.name} looks after it` : "Nobody looks after it yet"}</span></div>
                  <div className="row-aside">{plural(one.companies, "company", "companies")}</div>
                </li>
              ))}
            </ul>
          </Section>
        )}
      {making && <NewList view={view} onClose={() => setMaking(false)} />}
    </>
  );
}

const NOBODY = { value: "", label: "Nobody yet" };
const asOptions = (people: All["people"]) => people.map(({ id, name }) => ({ value: id, label: name }));
const MOST_NAMED = 6;
const known = (values: readonly string[]) => (values.length > 0 ? `In your CRM: ${values.slice(0, MOST_NAMED).join(", ")}${values.length > MOST_NAMED ? " and more" : ""}. Put a comma between two. ` : "Your CRM doesn't say this for any company yet. An owner can pick the field under Connections. ");

function NewList({ view: { people, owners, segments, regions }, onClose }: { view: All; onClose: () => void }) {
  const { say, person } = useSignedIn();
  const navigate = useNavigate();
  // The same for every try, so that pressing twice makes one list.
  const [id] = useState(() => crypto.randomUUID().replaceAll("-", ""));
  const [from, setFrom] = useState("hand");
  const save = async (read: (name: string) => string) => {
    const words = (name: string) => read(name).split(",").map((one) => one.trim()).filter(Boolean);
    const size = (name: string) => { const typed = read(name).trim().replaceAll(",", ""); if (typed !== "" && !/^\d{1,8}$/.test(typed)) throw checkFields({ [name]: "Enter a whole number, or leave it empty." }); return typed === "" ? null : Number(typed); };
    const filter = from !== "filter" ? null : { segments: words("segments"), regions: words("regions"), minEmployees: size("minEmployees"), maxEmployees: size("maxEmployees"), ownerId: owners.length > 0 ? read("crmOwner") || null : null, withoutDeal: read("withoutDeal") === "yes" };
    const made = await call("saveAccountList", { params: { id }, body: { name: read("name"), ownerId: read("ownerId") || null, filter } });
    say(from === "filter" ? `The list is made, with ${plural(made.companies, "company", "companies")}.` : "The list is made. Now add companies to it.");
    void navigate(`${PATH}?${new URLSearchParams({ list: made.id })}${from === "filter" ? "" : "#add"}`);
  };
  return (
    <Dialog title="New list" onClose={onClose}>
      <Form submit="Make the list" busyLabel="Making it…" onCancel={onClose} onSubmit={save}>
        <Field name="name" label="Name" maxLength={80} autoComplete="off" hint="Such as clinic groups in the West." />
        <SelectField name="ownerId" label="Who looks after it" value={person.id} options={[NOBODY, ...asOptions(people)]} />
        <SelectField name="from" label="Start with" value={from} onChange={setFrom} options={[{ value: "hand", label: "Companies I pick, or a file" }, { value: "filter", label: "Companies that have something in common" }]} />
        {from === "filter" && (
          <>
            <Field name="segments" label="Industry or kind of company" autoComplete="off" hint={`${known(segments)}Empty means any.`} />
            <Field name="regions" label="Region" autoComplete="off" hint={`${known(regions)}Empty means any.`} />
            <Field name="minEmployees" label="Staff, at least" inputMode="numeric" autoComplete="off" />
            <Field name="maxEmployees" label="Staff, at most" inputMode="numeric" autoComplete="off" />
            {owners.length > 0 && <SelectField name="crmOwner" label="Owner in your CRM" value="" options={[{ value: "", label: "Anyone" }, ...asOptions(owners)]} />}
            <CheckField name="withoutDeal" label="Only companies that never had a deal" checked={false} />
            <p className="muted">It is filled once, now. Companies that fit later don't join by themselves.</p>
          </>
        )}
      </Form>
    </Dialog>
  );
}

// --- One list ---

function OneList({ id }: { id: string }) {
  const loaded = useLoad("accountList", { params: { id } });
  return (
    <div className="account">
      <p><Link className="back" to={PATH}><Icon name="back" size={16} />All lists</Link></p>
      <Load from={loaded} name="this list" rows={8}>{(view) => <Page view={view} reload={loaded.reload} />}</Load>
    </div>
  );
}

/** What the list was made from, in words. */
function madeFrom(filter: NonNullable<View["filter"]>): string {
  const { segments, regions, minEmployees: from, maxEmployees: to, owner, withoutDeal } = filter;
  const size = from !== null && to !== null ? `${number(from)} to ${number(to)} staff` : from !== null ? `${number(from)} staff or more` : to !== null ? `${number(to)} staff or fewer` : null;
  return [segments.length > 0 && list(segments), regions.length > 0 && `in ${list(regions)}`, size, owner && `owned by ${owner}`, withoutDeal && "never had a deal"].filter(Boolean).join(", ");
}

const FIRST_ROWS = 50;
const FITS = { yes: ["good", "Fits"], no: ["bad", "Doesn't fit"], unknown: ["plain", "Can't tell"] } as const;

function Page({ view, reload }: { view: View; reload: () => Promise<void> }) {
  const { say } = useSignedIn();
  const navigate = useNavigate();
  const [open, setOpen] = useState<"change" | "delete" | null>(null);
  const { rows, totals, weeks, notes, canEdit } = view;
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const isCompared = rows.some((row) => row.fit !== null);
  const takeOff = async (row: View["rows"][number]) => { await call("takeOffAccountList", { params: { id: view.id }, body: { companyIds: [row.id] } }); say(`${row.name} is off the list.`); await reload(); };
  return (
    <>
      <div className="masthead">
        <div className="masthead-text">
          <h2>{view.name}</h2>
          <p className="muted">{view.owner ? `${view.owner.name} looks after it` : "Nobody looks after it yet"}. Made {day(view.createdOn)}{view.filter && `, from these conditions: ${madeFrom(view.filter)}`}.</p>
        </div>
        {canEdit && <div className="actions"><Button onClick={() => setOpen("change")}>Change</Button><Button kind="quiet" onClick={() => setOpen("delete")}>Delete</Button></div>}
      </div>
      <Section open title="Companies" note={rows.length > 0 ? `Open deals first, then the last contact. Meetings are those since ${day(weeks.at(-1)!.from)}.` : undefined}>
        {rows.length === 0 ? <p className="muted">Nobody is on this list yet. {canEdit ? "Add companies below." : "Owners and editors can add companies."}</p> : (
          <div className="scroll" tabIndex={0} role="region" aria-label="Table of companies">
            <table className="table report-table targets">
              <thead><tr><th scope="col">Company</th>{isCompared && <th scope="col">Ideal customer</th>}<th scope="col" className="num">Contacts</th><th scope="col">Last contact</th><th scope="col" className="num">Meetings</th><th scope="col">Open deal</th>{canEdit && <th scope="col"><span className="hidden">Change</span></th>}</tr></thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.id}>
                    <th scope="row"><Link to={`/m/accounts?${new URLSearchParams({ company: row.id })}`}>{row.name}</Link>{row.isCustomer && <> <Tag tone="good">Customer</Tag></>}<span className="muted under">{[row.industry, row.employees && `${row.employees} staff`].filter(Boolean).join(", ") || row.domain}</span></th>
                    {isCompared && <td className="wrap">{row.fit && <><Tag tone={FITS[row.fit.answer][0]}>{FITS[row.fit.answer][1]}</Tag><span className="muted under">{row.fit.why}</span></>}</td>}
                    <td className="num">{number(row.people)}</td>
                    <td>{row.lastContact ? day(row.lastContact) : <span className="muted">None we know of</span>}</td>
                    <td className="num">{number(row.meetings)}</td>
                    <td>{row.deal ? <>{row.deal.value ?? "No value"}{row.deal.count > 1 && <span className="muted under">{number(row.deal.count)} deals</span>}</> : <span className="muted">None</span>}</td>
                    {canEdit && <td><Act name="Take off" about={row.name} busy="Taking it off…" run={() => takeOff(row)} /></td>}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="sum"><th scope="row">All {totals.companies}</th>{isCompared && <td />}<td className="num">{totals.people}</td><td>{totals.inTouch} since {day(weeks.at(-1)!.from)}</td><td className="num">{totals.meetings}</td><td>{totals.openValue}<span className="muted under">{totals.openDeals} open</span></td>{canEdit && <td />}</tr></tfoot>
            </table>
          </div>
        )}
        {rows.length > shown.length && <p><Button onClick={() => setAll(true)}>Show all {number(rows.length)}</Button> <span className="muted">The first {FIRST_ROWS} are shown. The totals are of all.</span></p>}
        {notes.length > 0 && <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      </Section>
      {rows.length > 0 && (
        <Section title="By week" note="The whole list, newest week first.">
          <div className="scroll" tabIndex={0} role="region" aria-label="Table of weeks">
            <table className="table report-table">
              <thead><tr><th scope="col">Week</th><th scope="col" className="num">In contact with</th><th scope="col" className="num">Meetings</th><th scope="col" className="num">New deals</th></tr></thead>
              <tbody>{weeks.map((week) => <tr key={week.from}><th scope="row">{days(week)}{week.running && <span className="muted under">Not over yet</span>}</th><td className="num">{week.inTouch}</td><td className="num">{week.meetings}</td><td className="num">{week.newDeals}</td></tr>)}</tbody>
            </table>
          </div>
        </Section>
      )}
      {rows.length > 0 && <NewsSwitch id={view.id} view={view.news} reload={reload} />}
      {canEdit && <AddCompanies id={view.id} on={rows.map((row) => row.id)} onAdded={reload} />}
      <SimilarCompanies key={rows.length} id={view.id} canEdit={canEdit} onAdded={reload} />
      {open === "change" && <ChangeList view={view} reload={reload} onClose={() => setOpen(null)} />}
      {open === "delete" && <Confirm title={`Delete the list ${view.name}?`} yes="Delete it" busyLabel="Deleting…" danger onClose={() => setOpen(null)} onYes={async () => { await call("removeAccountList", { params: { id: view.id } }); say(`${view.name} is deleted.`); void navigate(PATH); }}><p>The companies stay in your CRM and under Accounts. Only the list goes.</p></Confirm>}
    </>
  );
}

function ChangeList({ view, reload, onClose }: { view: View; reload: () => Promise<void>; onClose: () => void }) {
  const { say } = useSignedIn();
  const lists = useLoad("accountLists");
  return (
    <Dialog title={`Change ${view.name}`} onClose={onClose}>
      <Load from={lists} name="the people here" rows={2}>{({ people }) => (
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => { await call("saveAccountList", { params: { id: view.id }, body: { name: read("name"), ownerId: read("ownerId") || null, filter: null } }); say("Saved."); await reload(); onClose(); }}>
          <Field name="name" label="Name" defaultValue={view.name} maxLength={80} autoComplete="off" />
          <SelectField name="ownerId" label="Who looks after it" value={view.owner?.id ?? ""} options={[NOBODY, ...asOptions(people)]} />
        </Form>
      )}</Load>
    </Dialog>
  );
}
