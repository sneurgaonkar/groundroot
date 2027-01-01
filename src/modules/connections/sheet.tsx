// A Google Sheet in place of a file: share it, name it, pick the tab, check
// the columns. After that it is read each night.
import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";
import { keyHelp, LetIn, Step, type Next } from "./connect.tsx";
import type { ToolShown } from "./output.ts";
import { Match } from "./upload.tsx";

type Kind = ToolShown["uploads"][number];
type Saved = Returns<"sheet">["sheet"];
type Found = Returns<"sheetTabs"> & { address: string };
type Picked = { tab: string; kind: Kind; read: Returns<"sheetColumns"> };
type Props = { tool: ToolShown; id: string; go: (next: Next) => Promise<void>; onClose: () => void };

export function Sheet({ tool, id, go, onClose }: Props) {
  const saved = useLoad("sheet", { params: { id } });
  const [found, setFound] = useState<Found | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  if (found && picked) {
    const { tab, kind, read } = picked;
    return <Match kind={kind} file={read} from="sheet" back={() => setPicked(null)} onImport={async (match, fixed) => go(await call("saveSheet", { params: { id }, body: { address: found.address, tab, object: kind.object, match, fixed } }))} />;
  }
  if (found) {
    return <PickTab tool={tool} found={found} saved={saved.data?.sheet ?? null} back={() => setFound(null)} onPick={async (tab, kind) => setPicked({ tab, kind, read: await call("sheetColumns", { params: { id }, body: { address: found.address, tab, object: kind.object } }) })} />;
  }
  return (
    <Step title="Share the sheet, then paste its address">
      <Load from={saved} name="your sheet" rows={4}>
        {({ email, sheet }) => (
          <>
            {email && <details className="more" open={sheet === null}><summary>First, share the sheet with this address</summary><div className="stack"><LetIn email={email} help={keyHelp(tool)} /></div></details>}
            <Form submit="Look at the sheet" busyLabel="Looking at the sheet…" onCancel={onClose} onSubmit={async (read) => {
              const address = read("address").trim();
              if (!address) throw checkFields({ address: "Paste the address of the sheet." });
              setFound({ ...(await call("sheetTabs", { params: { id }, body: { address } })), address });
            }}>
              <Field name="address" type="url" label="Address of the Google Sheet" defaultValue={sheet?.address} autoComplete="off" spellCheck={false} hint="Open the sheet, go to the right tab, and copy the address from the browser. It starts with https://docs.google.com/spreadsheets/." />
            </Form>
          </>
        )}
      </Load>
    </Step>
  );
}

function PickTab({ tool, found: { name, tabs, picked }, saved, back, onPick }: { tool: ToolShown; found: Found; saved: Saved; back: () => void; onPick: (tab: string, kind: Kind) => Promise<void> }) {
  const [tab, setTab] = useState(picked ?? (saved && tabs.includes(saved.tab) ? saved.tab : tabs.length === 1 ? tabs[0]! : ""));
  const [kind, setKind] = useState<Kind>(tool.uploads.find((one) => one.object === saved?.object) ?? tool.uploads[0]!);
  return (
    <Step title="Pick the tab">
      <p>Groundroot can open <strong>{name}</strong>. It reads one tab of it, and nothing else.</p>
      <Form submit="Show its columns" busyLabel="Looking at the tab…" onCancel={back} onSubmit={async () => {
        if (!tab) throw checkFields({ tab: "Pick the tab to read." });
        await onPick(tab, kind);
      }}>
        <SelectField name="tab" label="Tab" value={tab} onChange={setTab} options={[{ value: "", label: "Choose a tab" }, ...tabs.map((one) => ({ value: one, label: one }))]} />
        {tool.uploads.length > 1 && (
          <fieldset className="field">
            <legend>What is in it?</legend>
            {tool.uploads.map((upload) => <label key={upload.object} className="check"><input type="radio" name="object" value={upload.object} checked={upload.object === kind.object} onChange={() => setKind(upload)} />{upload.title}</label>)}
            <p className="hint">One tab brings one of these. What you have of the others stays as it is.</p>
          </fieldset>
        )}
        <p className="muted">It is read every night, and whenever you press Sync now. A row you change is updated here. A row you delete in the sheet stays here, as with a newer file.</p>
      </Form>
    </Step>
  );
}
