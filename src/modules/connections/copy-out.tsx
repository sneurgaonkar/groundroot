// The copy to the company's own BigQuery: how it stands, and turning it on,
// changing it and turning it off.
import { useEffect, useRef, useState } from "react";
import { FAIL_SAFE_DAYS, HISTORY_DAYS } from "../../copy-out/tables.ts";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, PasswordField, RadioField } from "../../web/form.tsx";
import { plural, when } from "../../web/format.ts";
import { Button, Dialog, ErrorNote, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad, type Loaded } from "../../web/use.ts";
import { Links, Steps } from "./connect.tsx";

type Copy = Returns<"copyOut">;
const POLL_MS = 3000;
const CLOUD = "https://console.cloud.google.com";
/** A key is far smaller than this. */
const MAX_KEY = 10_000;

export type CopyLoaded = Loaded<Copy>;
/** Asks again every few seconds while a copy runs, and not while nobody is looking. */
export function useCopy(): CopyLoaded {
  const loaded = useLoad("copyOut");
  const { data, busy, reload } = loaded;
  const asking = useRef(busy);
  asking.current = busy;
  const running = data?.running ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible" && !asking.current) void reload(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);
  return loaded;
}

/** While it is on it stands with what is connected, and before that at the end, because few companies need it. */
export const isInUse = ({ data }: CopyLoaded): boolean => data !== null && data.state !== "off";

export function CopyOut({ copy }: { copy: CopyLoaded }) {
  const { isOwner } = useSignedIn();
  const [open, setOpen] = useState<"on" | "change" | "off" | null>(null);
  const { data, reload } = copy;
  // Without a copy there is nothing for an editor to see or do.
  if (!isOwner && data?.state === "off" && data.tables === 0) return null;
  const close = () => setOpen(null);
  return (
    <Section title="Copy to your BigQuery" id="copy" note={isInUse(copy) ? undefined : "Only for a company that has its own data warehouse at Google."} aside={data && data.state !== "off" && (data.running ? <Tag>{data.state === "on" ? "Copying" : "Deleting"}</Tag> : data.problem ? <Tag tone="bad">Needs a look</Tag> : data.late ? <Tag tone="warn">Late</Tag> : data.state === "on" ? <Tag tone="good">On</Tag> : <Tag>Off soon</Tag>)}>
      <p role="status" className="hidden">{data?.running ? (data.state === "on" ? "The copy to BigQuery is running." : "The tables in BigQuery are being deleted.") : ""}</p>
      <Load from={copy} name="the copy to BigQuery" rows={2}>{(now) => <Standing copy={now} open={setOpen} reload={reload} />}</Load>
      {open === "on" && <TurnOn old={data?.dataset ?? null} onClose={close} reload={reload} />}
      {open === "change" && data && <Change copy={data} onClose={close} reload={reload} />}
      {open === "off" && data && <TurnOff copy={data} onClose={close} reload={reload} />}
    </Section>
  );
}

const alsoIn = ({ people, quotes }: Copy) => ["Numbers, companies, deals and campaigns", ...(people ? ["contacts with their emails"] : []), ...(quotes ? ["quotes marked safe to use"] : [])].join(", ");

function Standing({ copy, open, reload }: { copy: Copy; open: (what: "on" | "change" | "off") => void; reload: () => Promise<void> }) {
  const { isOwner, workspace, say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const { state, dataset, problem } = copy;
  const now = () => void run(async () => { await call("copyNow"); say(state === "on" ? "The copy has started." : "Trying again."); await reload(); });
  if (state === "off") {
    return (
      <div className="stack">
        {copy.tables > 0
          ? <LateNote title="An old copy is still at Google.">Nothing updates {dataset} any more, and forgetting a person doesn't reach it. If you don't need it, delete it in BigQuery.</LateNote>
          : <p>Once a day, Groundroot can copy its own tables there, so that your analysts can join them with everything else.</p>}
        {isOwner && <div className="actions"><Button onClick={() => open("on")}>Set up the copy</Button></div>}
      </div>
    );
  }
  if (state === "removing") {
    return (
      <div className="stack">
        <p>Groundroot is deleting its tables in {dataset}. After that, it forgets the key.</p>
        {problem && <LateNote title={problem.what}>{problem.next} You can also delete the dataset yourself in BigQuery, and then forget the key here.</LateNote>}
        {failure && <ErrorNote failure={failure} />}
        {isOwner && problem && (
          <div className="actions">
            <Button busy={busy} busyLabel="Starting…" onClick={now}>Try again now</Button>
            <Button onClick={() => void run(async () => { await call("turnOffCopy", { body: { tables: "keep" } }); say("Groundroot has forgotten the key."); await reload(); })}>Forget the key</Button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="stack">
      <dl className="tool-facts">
        <div><dt>Dataset</dt><dd>{dataset}</dd></div>
        <div><dt>What goes there each morning</dt><dd>{alsoIn(copy)}</dd></div>
        <div><dt>Last copy</dt><dd>{copy.lastOkAt ? `${when(copy.lastOkAt, workspace.timeZone)}, ${plural(copy.tables, "table")}` : "None yet"}</dd></div>
      </dl>
      <p className="muted">Whoever can open this dataset at Google sees all of it, whatever their role is here.</p>
      {problem ? <LateNote title={problem.what}>{problem.next}</LateNote>
        : copy.late && !copy.running && <LateNote title="The last copy is more than two days old.">Press Copy now. If it stays late, open Runs in Settings to see why.</LateNote>}
      {failure && <ErrorNote failure={failure} />}
      {isOwner && (
        <div className="actions">
          {!copy.running && <Button busy={busy} busyLabel="Starting…" onClick={now}>Copy now</Button>}
          <Button onClick={() => open("change")}>Change the copy</Button>
          <Button onClick={() => open("off")}>Turn off the copy</Button>
        </div>
      )}
    </div>
  );
}

/** The file is read here and sent like pasted text. It isn't stored anywhere as a file. */
async function keyIn(form: HTMLFormElement): Promise<string> {
  const input = form.elements.namedItem("key");
  const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined;
  if (file && file.size > MAX_KEY) throw checkFields({ key: "That file is too large to be a key. Choose the one that Google downloaded." });
  return file ? (await file.text()).trim() : "";
}

function Options({ people, quotes }: Pick<Copy, "people" | "quotes">) {
  return (
    <fieldset className="field">
      <legend>What else goes there</legend>
      <p className="hint">Numbers, companies, deals and campaigns always do, without anyone's name or email. A deal that is named after a person keeps its name.</p>
      <CheckField name="people" label="Contacts, with names and emails" checked={people} />
      <CheckField name="quotes" label="Customer quotes from calls" checked={quotes} hint="Only the ones someone marked safe to use, with the company's name and never the speaker's." />
    </fieldset>
  );
}

const STEPS = [
  "Open service accounts with the first link below, and pick the project that should hold the copy.",
  "Turn on the BigQuery API there, if it isn't on yet.",
  "Press Create service account and name it Groundroot copy. Give it one role on the project: BigQuery User. It can then make a dataset of its own, and sees none of your others.",
  "Click the email address of the new account and open Keys. Press Add key, then Create new key. Keep JSON, and press Create. Google downloads a file.",
];
const LINKS = [{ title: "Open service accounts", url: `${CLOUD}/iam-admin/serviceaccounts` }, { title: "Turn on the BigQuery API", url: `${CLOUD}/apis/library/bigquery.googleapis.com` }];

type DialogProps = { onClose: () => void; reload: () => Promise<void> };
function TurnOn({ old, onClose, reload }: DialogProps & { old: string | null }) {
  const { say } = useSignedIn();
  return (
    <Dialog title="Copy to your BigQuery" onClose={onClose}>
      <div className="stack">
        <p>This is a job for whoever looks after your warehouse. It needs a service account of its own, never one that Groundroot reads with.</p>
        <Steps items={STEPS} />
        <Links items={LINKS} />
        <Form submit="Turn on the copy" busyLabel="Making the dataset…" onCancel={onClose} onSubmit={async (read, form) => {
          const [key, dataset, password] = [await keyIn(form), read("dataset").trim(), read("password")];
          const missing = { ...(!key && { key: "Choose the file that Google downloaded." }), ...(!dataset && { dataset: "Give the dataset a name." }), ...(!password && { password: "Enter your password." }) };
          if (Object.keys(missing).length > 0) throw checkFields(missing);
          await call("turnOnCopy", { body: { key, dataset, location: read("location") === "EU" ? "EU" : "US", people: read("people") === "yes", quotes: read("quotes") === "yes", password } });
          say("The copy is on, and the first one has started.");
          await reload();
          onClose();
        }}>
          <Field name="key" type="file" accept=".json,application/json" label="Key file from Google" hint="Its name ends in .json. The key is encrypted before it is saved, and never shown again." />
          <Field name="dataset" label="Name of the new dataset" defaultValue={old?.split(".")[1] ?? "groundroot"} autoComplete="off" autoCapitalize="none" spellCheck={false} hint={old ? `Your last copy is in ${old}. With another name, that one stays there as it is.` : "Groundroot makes it, and never writes to one it didn't make."} />
          <RadioField name="location" label="Where Google keeps it" value="US" options={[{ value: "US", label: "United States", hint: "Pick the place of your other datasets, or they can't be joined." }, { value: "EU", label: "European Union", hint: "This can't be changed later." }]} />
          <Options people={false} quotes={false} />
          <p>Once it is there, everyone who can open the dataset at Google sees all of it, whatever their role is here. What you later delete or forget here goes with the next copy, but Google keeps old versions for {HISTORY_DAYS} days, and its support can bring them back for {FAIL_SAFE_DAYS} more. Copies that your analysts make are out of our reach.</p>
          <PasswordField name="password" label="Your Groundroot password" />
        </Form>
      </div>
    </Dialog>
  );
}

function Change({ copy, onClose, reload }: DialogProps & { copy: Copy }) {
  const { say } = useSignedIn();
  return (
    <Dialog title="Change the copy" onClose={onClose}>
      <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read, form) => {
        const [key, password] = [await keyIn(form), read("password")];
        if (!password) throw checkFields({ password: "Enter your password." });
        await call("changeCopy", { body: { people: read("people") === "yes", quotes: read("quotes") === "yes", ...(key && { key }), password } });
        say("Saved. A new copy has started.");
        await reload();
        onClose();
      }}>
        <Options people={copy.people} quotes={copy.quotes} />
        <p className="muted">If you take one away, Groundroot deletes its table at Google right after you save.</p>
        <Field name="key" type="file" accept=".json,application/json" label="New key file" hint="Only if the old key was deleted or has run out. It has to be from the same project." />
        <PasswordField name="password" label="Your Groundroot password" />
      </Form>
    </Dialog>
  );
}

function TurnOff({ copy, onClose, reload }: DialogProps & { copy: Copy }) {
  const { say } = useSignedIn();
  return (
    <Dialog title="Turn off the copy?" onClose={onClose}>
      <Form submit="Turn off" busyLabel="Turning off…" onCancel={onClose} onSubmit={async (read) => {
        const tables = read("tables") === "keep" ? "keep" : "delete";
        await call("turnOffCopy", { body: { tables } });
        say(tables === "keep" ? "The copy is off. The tables at Google stay as they are." : "The copy is off. The tables at Google are being deleted.");
        await reload();
        onClose();
      }}>
        <RadioField name="tables" label={`Groundroot's tables in ${copy.dataset}`} value="delete" options={[
          { value: "delete", label: "Delete them", hint: "Only Groundroot's own. The empty dataset stays, and so do tables that others put there." },
          { value: "keep", label: "Keep them", hint: "Groundroot can't update or delete them any more. That includes people who ask to be forgotten." },
        ]} />
        <p className="muted">The key itself keeps working until you delete it in Google Cloud, under Keys of the service account.</p>
      </Form>
    </Dialog>
  );
}
