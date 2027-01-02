// Adding companies to a list: looked up by name, or from a file.
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { number, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Load, Section } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { FileForm } from "../campaigns/file.tsx";

type Done = Returns<"addFileToAccountList">;

export function AddCompanies({ id, on, onAdded }: { id: string; /** Who is on the list already. */ on: readonly string[]; onAdded: () => Promise<void> }) {
  const [search, setSearch] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const field = useId();
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setSearch(String(new FormData(event.currentTarget).get("search")).trim()); };
  return (
    <Section id="add" title="Add companies" note="Only companies that are in your CRM can be on a list.">
      <div className="stack">
        <form role="search" aria-label="Companies to add" onSubmit={submit} className="look-up">
          <Icon name="search" size={16} />
          <label className="hidden" htmlFor={field}>Find a company to add</label>
          <input id={field} name="search" type="search" placeholder="Find a company to add" maxLength={100} autoComplete="off" />
          <button type="submit" className="button plain">Find</button>
        </form>
        {search && <Found key={search} id={id} search={search} on={on} onAdded={onAdded} />}
        <FileForm label="Or a file with companies" submit="Add the companies in this file" busyLabel="Looking them up…" hint="A CSV file with a column for Website or Company, up to 5,000 rows. We look for each by its website first, then by its full name. The file isn't kept."
          onFile={async (file) => { setDone(null); setDone(await call("addFileToAccountList", { params: { id }, file })); await onAdded(); }} />
        {done && <FileDone done={done} />}
      </div>
    </Section>
  );
}

function Found({ id, search, on, onAdded }: { id: string; search: string; on: readonly string[]; onAdded: () => Promise<void> }) {
  const { say } = useSignedIn();
  const found = useLoad("accounts", { query: { search } });
  const add = async (one: { id: string; name: string }) => { await call("addToAccountList", { params: { id }, body: { companyIds: [one.id] } }); say(`${one.name} is on the list.`); await onAdded(); };
  return (
    <Load from={found} name="the companies" rows={2}>{({ accounts, more }) => (
      <>
        <p role="status" className="muted">{accounts.length === 0 ? `No company in your CRM matches “${search}”.` : `Companies that match “${search}”.`}{more && " The first 25 are shown. Type more of the name to find another."}</p>
        {accounts.length > 0 && <ul className="rows">{accounts.map((one) => <li key={one.id}><div className="row-main"><span className="row-title">{one.name}</span>{one.domain && <span className="muted">{one.domain}</span>}</div><div className="row-aside">{on.includes(one.id) ? "On the list" : <Act name="Add" about={one.name} kind="plain" busy="Adding…" run={() => add(one)} />}</div></li>)}</ul>}
      </>
    )}</Load>
  );
}

function FileDone({ done: { added, already, unknown, unclear } }: { done: Done }) {
  const canOpen = useCanOpen();
  const { isOwner } = useSignedIn();
  const names = ({ count, names }: Done["unknown"]) => `${names.join(", ")}${count > names.length ? ` and ${number(count - names.length)} more` : ""}`;
  return (
    <div className="note" role="status">
      <p><strong>{added === 0 ? "No new company is on the list." : `${plural(added, "company is", "companies are")} new on the list.`}</strong>{already > 0 && ` ${plural(already, "was", "were")} on it already.`}</p>
      {unknown.count > 0 && <p>{plural(unknown.count, "company isn't", "companies aren't")} in your CRM: {names(unknown)}. Add them there, or {isOwner && canOpen("connections") ? <Link to="/m/connections">upload a file of companies under Connections</Link> : "ask an owner to upload a file of companies under Connections"}. Then upload this file again.</p>}
      {unclear.count > 0 && <p>{plural(unclear.count, "name belongs", "names belong")} to more than one company, so we didn't guess: {names(unclear)}. Put their website in the file, or find them above.</p>}
    </div>
  );
}
