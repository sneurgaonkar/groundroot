// Which tables of a data warehouse may be read, and which column is which.
import { useState } from "react";
import { API, type Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";
import { keyHelp, LetIn, Step, type Next } from "./connect.tsx";
import type { ToolShown } from "./output.ts";

type Found = Returns<"tableColumns"> & { object: Returns<"tables">["tables"][number]["object"] };
type Props = { tool: ToolShown; id: string; go: (next: Next) => Promise<void>; onClose: () => void };
export function Tables({ tool, id, go, onClose }: Props) {
  const saved = useLoad("tables", { params: { id } });
  const [names, setNames] = useState<Record<string, string> | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  if (found) return <Columns tool={tool} id={id} found={found} go={go} back={() => setFound(null)} />;
  return (
    <Step title="Name the tables">
      <Load from={saved} name="your tables" rows={4}>
        {({ email, tables }) => (
          <>
            {email && <details className="more" open={tables.length === 0}><summary>First, let Groundroot into these tables</summary><div className="stack"><LetIn email={email} help={keyHelp(tool)} /></div></details>}
            <Form submit="Show their columns" busyLabel="Looking at the tables…" onCancel={onClose} onSubmit={async (read) => {
              const typed = Object.fromEntries(tool.uploads.map(({ object }) => [object, read(object).trim()]));
              if (Object.values(typed).every((name) => name === "")) throw new ApiFailure("no_table", "No table is named yet.", "Name at least one, then continue.");
              const all: Found[] = [];
              for (const { object } of tool.uploads) {
                if (typed[object] === "") continue;
                const asked = API.tableColumns.query.safeParse({ object, table: typed[object] });
                if (!asked.success) throw checkFields({ [object]: asked.error.issues[0]!.message });
                try {
                  all.push({ object: asked.data.object, ...(await call("tableColumns", { params: { id }, query: asked.data })) });
                } catch (error) {
                  // Which of them it was stands at its own field.
                  throw error instanceof ApiFailure && error.code.startsWith("warehouse_") ? checkFields({ [object]: `${error.what} ${error.next}` }) : error;
                }
              }
              setNames(typed as Record<string, string>);
              setFound(all);
            }}>
              {tool.uploads.map(({ object, title }) => (
                <Field key={object} name={object} label={`Table with ${title.toLowerCase()}`} defaultValue={names?.[object] ?? tables.find((one) => one.object === object)?.table ?? ""} autoComplete="off" autoCapitalize="none" spellCheck={false} hint={object === "companies" ? "Copy its ID from BigQuery, such as harborlane-data.sales.companies. Leave a line empty if you don't have it." : undefined} />
              ))}
              <p className="muted">Only these can be read. Groundroot refuses every other table itself, before it asks. Each question to BigQuery may cost you a little at Google, once a night for each table.</p>
            </Form>
          </>
        )}
      </Load>
    </Step>
  );
}

function Columns({ tool, id, found, go, back }: { tool: ToolShown; id: string; found: Found[]; go: Props["go"]; back: () => void }) {
  return (
    <Step title="Check the columns">
      <p>Only the columns you pick here are read. Fix any line that is wrong.</p>
      <Form submit="Allow and load" busyLabel="Saving…" onCancel={back} onSubmit={async (read) => {
        const missing: Record<string, string> = {};
        const tables = found.map(({ object, table }) => {
          const match: Record<string, string> = {};
          for (const { name, required } of tool.uploads.find((one) => one.object === object)!.columns) {
            const picked = read(`${object}-${name}`);
            if (picked) match[name] = picked;
            else if (required) missing[`${object}-${name}`] = "Pick the column that holds this.";
          }
          return { object, table, match };
        });
        if (Object.keys(missing).length > 0) throw checkFields(missing);
        await go(await call("saveTables", { params: { id }, body: { tables } }));
      }}>
        {found.map(({ object, table, columns, match }) => {
          const { title, columns: ours } = tool.uploads.find((one) => one.object === object)!;
          return (
            <fieldset key={object} className="field">
              <legend>{title}, from <code>{table}</code></legend>
              {ours.map(({ name, label, help, required }) => (
                <SelectField key={name} name={`${object}-${name}`} label={required ? `${label} (needed)` : label} hint={help || undefined} value={match[name] ?? ""}
                  options={[{ value: "", label: required ? "Choose a column" : "Don't read it" }, ...columns.map((one) => ({ value: one, label: one }))]} />
              ))}
            </fieldset>
          );
        })}
      </Form>
    </Step>
  );
}
