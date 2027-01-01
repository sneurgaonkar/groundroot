import { useState } from "react";
import { call, checkFields } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { Dialog } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import type { ToolShown } from "./output.ts";
import { bringsData, isAsked, KEY_HOME, secretWord } from "./words.ts";

/** Keeping the data is the first choice. Deleting it takes a second choice and the tool's name. */
export function Disconnect({ tool, startWith, onClose, refresh }: { tool: ToolShown; startWith: "keep" | "delete"; onClose: () => void; refresh: () => Promise<void> }) {
  const { say, refresh: lookAgain } = useSignedIn();
  const { title } = tool;
  const connection = tool.connection!;
  const [data, setData] = useState(startWith);
  const only = startWith === "delete"; // It is disconnected already.
  const hasData = bringsData(tool);
  const remove = data === "delete";
  return (
    <Dialog title={only ? `Delete the data from ${title}?` : `Disconnect ${title}?`} onClose={onClose}>
      <Form submit={remove ? "Delete the data" : "Disconnect"} danger={remove} busyLabel={remove ? "Deleting…" : "Disconnecting…"} onCancel={onClose} onSubmit={async (read) => {
        if (remove && read("typed").trim().toLowerCase() !== title.toLowerCase()) throw checkFields({ typed: `Type ${title} to delete its data.` });
        try {
          await call("disconnect", { params: { id: connection.id }, query: { data } });
        } finally {
          // Even a refusal can mean that part of it is done.
          await refresh();
          if (!hasData) await lookAgain(); // Other pages name the chat that is connected.
        }
        say(remove ? `The data from ${title} is being deleted.` : `${title} is disconnected.${hasData ? " What it brought is still here." : ""}`);
        onClose();
      }}>
        {!only && <p>Groundroot stops {isAsked(tool) ? `asking ${title}` : hasData ? `reading from ${title}` : "sending notes"} at once{connection.route === "direct" ? ` and forgets the ${secretWord(tool)}` : ""}. Nothing in {title} itself changes.{tool.kind === "hubspot" && " If Clean-up may change close dates there, that ends too."}</p>}
        {!only && hasData && (
          <fieldset className="field">
            <legend>What it brought so far</legend>
            {([["keep", "Keep it", "Your history stays on every page. You can connect again later and carry on."], ["delete", "Delete it", "Everything that came from here goes away, for everyone. This can't be undone."]] as const).map(([value, label, hint]) => (
              <div key={value} className="choice">
                <label className="check"><input type="radio" name="data" value={value} checked={data === value} onChange={() => setData(value)} aria-describedby={`data-${value}`} />{label}</label>
                <p id={`data-${value}`} className="hint">{hint}</p>
              </div>
            ))}
          </fieldset>
        )}
        {only && <p>Everything that came from {title} goes away, for everyone. This can't be undone. Backups made earlier still hold it until they are replaced.</p>}
        {remove && <Field name="typed" label={`Type ${title} to confirm`} autoComplete="off" autoCapitalize="none" spellCheck={false} />}
        {!only && connection.route === "direct" && <p className="muted">{KEY_HOME[tool.kind]}</p>}
      </Form>
    </Dialog>
  );
}
