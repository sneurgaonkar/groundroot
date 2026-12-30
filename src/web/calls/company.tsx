// Picks one company: from a few that are likely, or by its name.
import { useId, useState } from "react";
import { call } from "../api.ts";
import { Button, ErrorNote } from "../parts.tsx";
import { useAction } from "../use.ts";

export type Company = { id: string; name: string };

/** `value` is undefined until something is picked. null means "none of them". */
export function CompanyPick({ likely, value, onChange }: { likely: (Company & { why?: string })[]; value: Company | null | undefined; onChange: (company: Company | null) => void }) {
  const [found, setFound] = useState<Company[] | null>(null);
  const [search, setSearch] = useState("");
  const { busy, failure, run } = useAction();
  const id = useId();
  const known = [...new Map([...likely, ...(value ? [value] : []), ...(found ?? [])].map((one) => [one.id, one])).values()] as (Company & { why?: string })[];
  const look = () => void run(async () => setFound((await call("findCompanies", { body: { search } })).companies));
  return (
    <fieldset className="field">
      <legend>Which company was it with?</legend>
      {known.map((one) => (
        <label key={one.id} className="check"><input type="radio" name={`${id}-company`} checked={value?.id === one.id} onChange={() => onChange({ id: one.id, name: one.name })} />
          <span>{one.name}{one.why && <span className="muted"> · {one.why}</span>}</span></label>
      ))}
      <label className="check"><input type="radio" name={`${id}-company`} checked={value === null} onChange={() => onChange(null)} />None of these, or not in our CRM</label>
      <div className="with-button">
        {/* Inside another form, Enter must search and not send that form. */}
        <input type="search" aria-label="Find another company" placeholder="Find another company" value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); look(); } }} />
        <Button busy={busy} busyLabel="Searching…" onClick={look}>Search</Button>
      </div>
      {failure && <ErrorNote failure={failure} />}
      {found && !busy && <p role="status" className="hint">{found.length === 0 ? "No company has that name. Check the spelling, or go on without one." : found.length === 1 ? "One company found. It's in the list above." : `${found.length} companies found. They are in the list above.`}</p>}
    </fieldset>
  );
}
