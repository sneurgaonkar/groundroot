// How often a tool syncs, and what of a CRM counts. What changes is shown before it is saved.
import { useId, useState } from "react";
import type { CountingInput, SyncHours, SyncSettings } from "../../core/api/syncing.ts";
import { API } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { plural, when } from "../../web/format.ts";
import { Dialog, LateNote, Load, Skeleton } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import type { ToolShown } from "./output.ts";

const OFTEN: Record<`${SyncHours}`, string> = { null: "Each night", 4: "Every 4 hours", 1: "Every hour", 0: "Only by hand" };
export const oftenWords = (hours: SyncHours): string => OFTEN[`${hours}`];
const ABOUT: Record<`${SyncHours}`, string> = {
  null: "The standard. Some tools also bring new meetings, signups or activity during the day.",
  4: "Everything comes in six times a day.", 1: "Everything comes in once an hour.", 0: "Nothing comes in until an owner presses Sync now. Pages don't call it late.",
};
const same = (a: CountingInput, b: CountingInput) => JSON.stringify({ ...a, leaveOut: [...a.leaveOut].sort() }) === JSON.stringify({ ...b, leaveOut: [...b.leaveOut].sort() });

type Props = { tool: ToolShown; onClose: () => void; refresh: () => Promise<void> };
export function SyncChoices(props: Props) {
  const { tool, onClose } = props;
  const from = useLoad("syncSettings", { params: { id: tool.connection!.id } });
  return (
    <Dialog title={`How ${tool.title} syncs`} onClose={onClose}>
      {/* Never from what was kept: someone may have chosen otherwise meanwhile, and saving would undo it. */}
      {from.busy && !from.failure ? <Skeleton name={`how ${tool.title} syncs`} /> : <Load from={from} name={`how ${tool.title} syncs`}>{(settings) => <Choose {...props} settings={settings} />}</Load>}
    </Dialog>
  );
}

function Choose({ tool, onClose, refresh, settings }: Props & { settings: SyncSettings }) {
  const { say, workspace } = useSignedIn();
  const id = useId();
  const [hours, setHours] = useState(settings.hours);
  const [counting, setCounting] = useState(settings.counting);
  /** What saving would change. null until someone asked, and again after each new choice. */
  const [changes, setChanges] = useState<string[] | null>(null);
  const change = (part: Partial<CountingInput>) => { setCounting((old) => old && { ...old, ...part }); setChanges(null); };
  const counts = counting !== null && !same(counting, settings.counting!);
  const params = { id: tool.connection!.id };
  const gone = counting?.leaveOut.filter((one) => !settings.pipelines.some((pipeline) => pipeline.id === one)) ?? [];
  return (
    <div className="stack">
      <p>
        {settings.last ? `The last sync started ${when(settings.last, workspace.timeZone)}.` : "It hasn't synced yet."}{" "}
        {settings.next ? `The next one starts about ${when(settings.next, workspace.timeZone)}.` : "No other is planned. It syncs when an owner presses Sync now."}
      </p>
      <Form submit={counts && changes === null ? "See what changes" : "Save"} busyLabel={counts && changes === null ? "Counting…" : "Saving…"} onCancel={onClose} onSubmit={async () => {
        if (counts && changes === null) return setChanges((await call("previewCounting", { params, body: API.previewCounting.body.parse(counting) })).changes);
        await call("saveSyncSettings", { params, body: API.saveSyncSettings.body.parse({ hours, counting: counts ? counting : null }) });
        await refresh();
        say(counts ? "Saved. Your numbers follow at once, and the list of changes says so." : "Saved.");
        onClose();
      }}>
        <fieldset className="field">
          <legend>How often</legend>
          {settings.options.map(({ hours: one, reason }) => (
            <div key={`${one}`} className="choice">
              <label className="check"><input type="radio" name="hours" value={`${one}`} checked={hours === one} disabled={reason !== null && hours !== one} onChange={() => setHours(one)} aria-describedby={`${id}-${one}`} />{oftenWords(one)}</label>
              <p id={`${id}-${one}`} className="hint">{reason ?? ABOUT[`${one}`]}</p>
            </div>
          ))}
        </fieldset>
        {counting && (
          <>
            <fieldset className="field" aria-describedby={`${id}-counts`}>
              <legend>What counts</legend>
              <p id={`${id}-counts`} className="hint">What you leave out still comes in and isn't deleted. It only stops counting in your numbers. Choose it again, and they are as they were.</p>
              <div className="checks">
                <label className="check"><input type="checkbox" name="leads" checked={counting.leads} onChange={({ target }) => change({ leads: target.checked })} />Leads</label>
                <label className="check"><input type="checkbox" name="deals" checked={counting.deals} onChange={({ target }) => change({ deals: target.checked })} />Deals</label>
              </div>
            </fieldset>
            {counting.deals && settings.pipelines.length > 0 && (
              <fieldset className="field">
                <legend>Pipelines that count</legend>
                <p className="hint">A new pipeline counts until you untick it here.</p>
                <div className="choices">
                  {settings.pipelines.map(({ id: one, name, deals }) => (
                    <label key={one} className="check"><input type="checkbox" name={`pipeline:${one}`} checked={!counting.leaveOut.includes(one)} onChange={({ target }) => change({ leaveOut: target.checked ? counting.leaveOut.filter((other) => other !== one) : [...counting.leaveOut, one] })} />
                      <span>{name} <span className="muted">{plural(deals, "deal")}</span></span>
                    </label>
                  ))}
                </div>
                {gone.length > 0 && <p className="hint">{plural(gone.length, "pipeline")} that you left out before {gone.length === 1 ? "isn't" : "aren't"} in {tool.title} any more.</p>}
              </fieldset>
            )}
            <Field name="from" type="date" label="Only what was created from this day on" hint="Leave it empty to count everything. Companies and people stay on their pages either way." value={counting.from ?? ""} onChange={({ target }) => change({ from: target.value || null })} />
          </>
        )}
        <div role="status">
          {counts && changes !== null && (
            <LateNote title="This changes your numbers.">
              {changes.length === 0 ? "Nothing that is here now counts differently. It applies to what comes in later." : <ul>{changes.map((one) => <li key={one}>{one}</li>)}</ul>}
              <p>It goes into the list of changes, and the pages it touches say it.</p>
            </LateNote>
          )}
        </div>
      </Form>
    </div>
  );
}
