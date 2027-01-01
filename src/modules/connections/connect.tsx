// Connecting a tool, one calm step at a time, in one dialog.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, PasswordField } from "../../web/form.tsx";
import { Button, Dialog, ErrorNote, LateNote, Load } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { OnTrail, TrailHere } from "../../web/trail.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import type { Returns } from "../../core/contract.ts";
import type { KeyHelp, ToolShown } from "./output.ts";
import { SignupSteps } from "./steps.tsx";
import { Sheet } from "./sheet.tsx";
import { Tables } from "./tables.tsx";
import { Channels } from "./channels.tsx";
import { CalendarFile, Calendars } from "./calendars.tsx";
import { Upload } from "./upload.tsx";
import { Icon } from "../../web/icons.tsx";
import { bringsData, chatOf, isAsked, isUploadedCalls, picksWhat, readsCalendar, readsSheets, trailOf, withArticle } from "./words.ts";

export type Start = { step: "paste" | "choose" | "sheet" | "file" };
export type Next = Returns<"connect">;

type Props = { tool: ToolShown; start: Start; onClose: () => void; refresh: () => Promise<void>; wait: (on: boolean) => void };
export function Connect({ tool, start, onClose, refresh, wait }: Props) {
  const { say, refresh: lookAgain } = useSignedIn();
  const [at, setAt] = useState(start);
  const [id, setId] = useState(tool.connection?.id ?? "");

  const go = useCallback(async (next: Next) => {
    setId(next.id);
    await refresh();
    if (!bringsData(tool)) await lookAgain(); // Other pages name the chat that is connected.
    if (next.next === "choose") return setAt({ step: readsSheets(tool) ? "sheet" : "choose" });
    say(next.next === "syncing" ? `${tool.title} is connected and loading. You can use Groundroot meanwhile.` : !bringsData(tool) ? `${tool.title} is connected. Look in the channel: a first note is there, or arrives in a moment.` : isAsked(tool) ? `${tool.title} is connected. Nothing is asked until you switch it on under Signals, AI answers.` : tool.kind === "slack_channels" ? "Saved. Now post the notice, and reading starts." : "Saved.");
    onClose();
  }, [refresh, lookAgain, say, onClose, tool]);

  // Someone who only changes what they picked has one thing to do, and no steps.
  const trail = (start.step === "choose" || start.step === "sheet") && tool.connection?.state === "connected" ? [] : trailOf(tool, at.step);
  return (
    <Dialog title={at.step === "choose" ? tool.choice!.title : at.step === "file" ? `Upload a file: ${tool.title}` : readsSheets(tool) ? `Read a Google Sheet: ${tool.title}` : `Connect ${tool.title}`} onClose={onClose}>
      <OnTrail steps={trail} at={at.step === "choose" || at.step === "sheet" ? 1 : 0}>
      {at.step === "choose" && (tool.choice!.what === "tables" ? <Tables tool={tool} id={id} go={go} onClose={onClose} /> : tool.choice!.what === "steps" ? <SignupSteps id={id} go={go} onClose={onClose} /> : tool.choice!.what === "channels" ? <Channels id={id} go={go} onClose={onClose} /> : tool.choice!.what === "calendars" ? <Calendars tool={tool} id={id} go={go} onClose={onClose} /> : <Choose tool={tool} id={id} go={go} onClose={onClose} />)}
      {at.step === "sheet" && <Sheet tool={tool} id={id} go={go} onClose={onClose} />}
      {at.step === "paste" && <Paste tool={tool} go={go} onClose={onClose} />}
      {at.step === "file" && (readsCalendar(tool) ? <CalendarFile tool={tool} refresh={refresh} onClose={onClose} /> : <Upload tool={tool} refresh={refresh} wait={wait} onClose={onClose} />)}
      </OnTrail>
    </Dialog>
  );
}

/** Each step starts with a heading that takes focus, so that a screen reader and the keyboard follow along. */
export function Step({ title, at, children }: { title: string; /** For a tool that has several steps of one kind, which one this is. */ at?: number; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    heading.current?.closest("dialog")?.scrollTo(0, 0);
  }, []);
  return <div className="stack step"><TrailHere at={at} /><h3 ref={heading} tabIndex={-1}>{title}</h3>{children}</div>;
}
export const Steps = ({ items }: { items: string[] }) => <ol className="steps">{items.map((item) => <li key={item}>{item}</li>)}</ol>;
export const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}<span className="hidden"> (opens a new tab)</span></a>;
export const Links = ({ items }: { items: KeyHelp["links"] }) => items.length > 0 && <ul className="outs">{items.map(({ title, url }) => <li key={url}><Out to={url}><Icon name="up" size={16} />{title}</Out></li>)}</ul>;

/** What a tool shares by one way of connecting, and every company that sees it. */
/** Next to every way to connect. */
export function Shares({ tool, route }: { tool: ToolShown; route: string }) {
  return <details className="more"><summary>What it brings, and who sees it</summary><div className="stack"><p>{tool.brings}</p><Access tool={tool} route={route} /></div></details>;
}
export function Access({ tool, route }: { tool: ToolShown; route: string }) {
  const access = tool.connection?.route === route ? tool.connection.access : tool.routes.find((way) => way.route === route)!.access;
  const brings = bringsData(tool);
  return (
    <div className="stack access">
      {access.reads.length > 0 && <div><h3>What Groundroot reads</h3><ul>{access.reads.map((item) => <li key={item}>{item}</li>)}</ul></div>}
      {access.wider && <div><h3>What the key allows</h3><p>{access.wider}</p></div>}
      <p>{isUploadedCalls(tool) ? "Nothing is asked from another tool." : isAsked(tool) ? "Groundroot sends one question at a time from your list, up to a fixed number each month. It refuses to send anything else." : tool.kind === "slack_channels" ? "Groundroot only reads, apart from one fixed notice in each channel, which you post with a button. It has its own short list of what it may ask for, and refuses everything else." : brings ? "Groundroot only reads. It has its own short list of what it may ask for, and refuses everything else." : `Groundroot only posts its own notes, and only to the channel you pick in ${chatOf(tool)}. It refuses everything else.`}</p>
      {access.passesThrough.length > 0 && <div><h3>Who sees it on the way</h3><ul>{access.passesThrough.map((item) => <li key={item.name}><strong>{item.name}:</strong> {item.sees}</li>)}</ul></div>}
    </div>
  );
}

/** Known obstacles, closed until someone meets one. */
const Trouble = ({ items }: { items: KeyHelp["trouble"] }) => items.map(({ title, text, links }) => (
  <details key={title} className="more"><summary>{title}</summary><div className="stack"><p>{text}</p><Links items={links} /></div></details>
));

/** The address that a key signs in as, and how to let it in at the tool. */
export function LetIn({ email, help }: { email: string; help: KeyHelp }) {
  const box = useRef<HTMLInputElement>(null);
  const field = useId();
  const [note, setNote] = useState("");
  const copy = async () => {
    box.current?.select();
    try {
      await navigator.clipboard.writeText(email);
      setNote("Copied.");
    } catch {
      setNote("Your browser didn't allow copying. The address is selected, so press Ctrl+C, or Command+C on a Mac.");
    }
  };
  return (
    <>
      <div className="field">
        <label htmlFor={field}>Address of the service account</label>
        <div className="with-button">
          <input ref={box} id={field} type="text" readOnly value={email} onFocus={(event) => event.currentTarget.select()} />
          <Button onClick={() => void copy()}>Copy</Button>
        </div>
        <p role="status">{note}</p>
      </div>
      <Steps items={help.letIn!.steps} />
      <Links items={help.letIn!.links} />
      {/* The first one is about making a key, and that is done. */}
      <Trouble items={help.trouble.slice(1)} />
    </>
  );
}

const MANY = 10;
function Choose({ tool, id, go, onClose }: { tool: ToolShown; id: string; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const list = useLoad("connectionChoices", { params: { id } });
  const help = keyHelp(tool);
  const { data, busy, reload } = list;
  const again = (kind: "main" | "quiet") => <Button kind={kind} busy={busy} busyLabel="Looking again…" onClick={() => void reload()}>Look again</Button>;
  if (data?.choices.length === 0) {
    return (
      <Step title={`Let Groundroot into ${tool.title}`}>
        <p>{isAsked(tool) ? "The key works, but it may not use any model yet. Allow the models for this key in your account there, then look again." : `The key works, but it can't see ${withArticle(picksWhat(tool))} yet. Add this address, then look again. It can take a few minutes to show up.`}</p>
        {data.email && <LetIn email={data.email} help={help} />}
        {list.failure && <ErrorNote failure={list.failure} />}
        <div className="actions"><Button onClick={onClose}>Close for now</Button>{again("main")}</div>
      </Step>
    );
  }
  return (
    <Step title={tool.choice!.asksBrandWords ? "Pick one, and check your names" : "Pick one"}>
      <p>{tool.choice!.help}</p>
      <Load from={list} name="the list" rows={3}>
        {({ choices, email }) => (
          <>
            <ChooseForm tool={tool} id={id} choices={choices} go={go} onClose={onClose} />
            {email && <details className="more"><summary>The right {picksWhat(tool)} isn't here</summary><div className="stack"><p>Let this address into {tool.title} for that {picksWhat(tool)}, then look again.</p><LetIn email={email} help={help} /><div className="actions">{again("quiet")}</div></div></details>}
          </>
        )}
      </Load>
    </Step>
  );
}

/** Someone may go through the list with the arrow keys, so it waits until they stop. */
const SETTLE_MS = 400;
/** Fills in the names from the picked website. What a person typed or saved is never replaced. */
function useNames(id: string, picked: string, saved: readonly string[]) {
  const [value, setValue] = useState(saved.join(", "));
  const [say, setSay] = useState("");
  const own = useRef(saved.length > 0);
  useEffect(() => {
    if (!picked || own.current) return;
    const stop = new AbortController();
    setValue("");
    setSay("Looking for your names on the website. You can also type them.");
    const timer = setTimeout(() => {
      call("suggestNames", { params: { id }, body: { choiceId: picked }, signal: stop.signal }).then(({ names, note }) => {
        if (stop.signal.aborted || own.current) return;
        setValue(names.join(", "));
        const check = names.length === 0 ? "Type your names yourself." : "Check them, and add common misspellings if you like.";
        setSay(note === null ? `Suggested from your website. ${check}` : `${note} ${names.length === 0 ? "" : "This comes from its address. "}${check}`);
      }, () => {
        if (!stop.signal.aborted && !own.current) setSay("We couldn't look up your names just now. Type them yourself.");
      });
    }, SETTLE_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [id, picked]);
  return { value, say, type: (text: string) => { own.current = true; setSay(""); setValue(text); } };
}

function ChooseForm({ tool, id, choices, go, onClose }: { tool: ToolShown; id: string; choices: Returns<"connectionChoices">["choices"]; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const now = tool.connection?.choice ?? null;
  const [picked, setPicked] = useState(choices.length === 1 ? choices[0]!.id : choices.find((choice) => choice.label === now)?.id ?? "");
  const [search, setSearch] = useState("");
  const name = useId();
  const names = useNames(id, tool.choice!.asksBrandWords ? picked : "", tool.connection?.brandWords ?? []);
  const found = choices.filter((choice) => choice.id === picked || choice.label.toLowerCase().includes(search.trim().toLowerCase()));
  // Another website's daily numbers would mix with these.
  const replaces = !isAsked(tool) && now !== null && picked !== "" && choices.find((choice) => choice.id === picked)?.label !== now;
  return (
    <Form submit={replaces ? "Switch and replace the numbers" : "Save"} busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
      if (!picked) throw new ApiFailure("nothing_picked", `No ${picksWhat(tool)} is picked yet.`, "Pick one from the list, then save.");
      const brandWords = read("brandWords").split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
      if (tool.choice!.asksBrandWords && brandWords.length === 0) throw checkFields({ brandWords: "Enter at least one, such as your company's name." });
      await go(await call("choose", { params: { id }, body: { choiceId: picked, ...(tool.choice!.asksBrandWords && { brandWords }) } }));
    }}>
      {choices.length > MANY && <Field name="search" label={`Find ${withArticle(picksWhat(tool))}`} value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" hint={`${found.length} of ${choices.length} shown.`} />}
      <fieldset className="field">
        <legend>{{ website: "Websites", "ad account": "Ad accounts", model: "Models" }[picksWhat(tool)]}</legend>
        <div className="choices">
          {found.map((choice) => <label key={choice.id} className="check"><input type="radio" name={name} value={choice.id} checked={choice.id === picked} onChange={() => setPicked(choice.id)} />{choice.label}</label>)}
        </div>
      </fieldset>
      {tool.choice!.asksBrandWords && <Field name="brandWords" label="Your own names" value={names.value} onChange={(event) => names.type(event.target.value)} autoComplete="off" hint="Separate them with commas, such as harbor lane, harborlane. Searches with one of them count as people who already know you." />}
      {tool.choice!.asksBrandWords && <p role="status" className="muted">{names.say}</p>}
      {replaces && <LateNote title={`This replaces the numbers of ${now}.`}>All daily numbers from {tool.title} so far are deleted, so that two {picksWhat(tool)}s never mix. Then the numbers of the new one load.</LateNote>}
    </Form>
  );
}

export const keyHelp = (tool: ToolShown): KeyHelp => tool.routes.find((way) => way.route === "direct")!.needsKey!;
/** The tools with a page of their own in the guide. */
const GUIDE_OF: Partial<Record<ToolShown["kind"], string>> = { salesforce: "The same steps in the guide, with the list of fields", attio: "The same steps in the guide, with the attributes that Groundroot looks for", pipedrive: "The same steps in the guide, with the rights the user needs and the fields that Groundroot looks for" };
/** A key is far smaller than this. */
const MAX_KEY = 10_000;

function Paste({ tool, go, onClose }: { tool: ToolShown; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const way = tool.routes.find((item) => item.route === "direct")!;
  const help = keyHelp(tool);
  const [another, setAnother] = useState(help.shared === null);
  if (!another) return <Share tool={tool} shared={help.shared!} go={go} onClose={onClose} onAnother={() => setAnother(true)} />;
  return (
    <Step title={help.heading}>
      <p>{way.how}</p>
      <Steps items={help.steps} />
      {GUIDE_OF[tool.kind] && <p><Out to={`/help/${tool.kind}`}>{GUIDE_OF[tool.kind]}</Out></p>}
      <Links items={help.links} />
      {help.copy && <details className="more"><summary>{help.copy.label}</summary><pre tabIndex={0} className="snippet">{help.copy.text}</pre></details>}
      <Form submit={help.submit} busyLabel="Checking the key…" onCancel={onClose} onSubmit={async (read, form) => {
        const chosen = form.elements.namedItem("file");
        const file = chosen instanceof HTMLInputElement ? chosen.files?.[0] : undefined;
        if (file && file.size > MAX_KEY) throw checkFields({ file: "That file is too large to be a key. Choose the one that Google downloaded." });
        // The file is read here and sent like pasted text. It isn't stored anywhere as a file.
        const key = (file ? await file.text() : read("key")).trim();
        if (!key) throw checkFields(help.isFile ? { file: "Choose the file, or paste its text below." } : { key: "Paste it here." });
        if (key.length > MAX_KEY) throw checkFields({ key: "That is too long to be a key." });
        const address = help.address ? read("address").trim() : undefined;
        if (address === "") throw checkFields({ address: help.address!.isId ? "Paste it here." : "Paste the address here." });
        const clientId = help.clientId ? read("clientId").trim() : undefined;
        if (clientId === "") throw checkFields({ clientId: "Paste it here." });
        await go(await call("connect", { body: { kind: tool.kind, route: "direct", key, ...(address && { address }), ...(clientId && { clientId }) } }));
      }}>
        {help.isFile && <Field name="file" type="file" accept=".json,application/json" label="Key file from Google" hint="Its name ends in .json." />}
        {help.clientId && <Field name="clientId" label={help.clientId.label} hint={help.clientId.hint} autoComplete="off" spellCheck={false} />}
        <PasswordField name="key" label={help.label} isNew hint={`${help.isFile ? "Only if you'd rather paste it: open the file and copy everything in it. " : ""}It is encrypted before it is saved, and never shown again.`} />
        {help.address && <Field name="address" type={help.address.isId ? "text" : "url"} label={help.address.label} hint={help.address.hint} autoComplete="off" spellCheck={false} />}
      </Form>
      {help.trouble.length > 0 && <div className="trouble"><h3>If something is in the way</h3><Trouble items={help.trouble} /></div>}
      <Shares tool={tool} route="direct" />
    </Step>
  );
}

/** One Google key works for every Google tool, so the next one takes a click. */
function Share({ tool, shared, go, onClose, onAnother }: { tool: ToolShown; shared: NonNullable<KeyHelp["shared"]>; go: (next: Next) => Promise<void>; onClose: () => void; onAnother: () => void }) {
  const { busy, failure, run } = useAction();
  return (
    <Step title={`Use the key from ${shared.tool}`}>
      <p>{shared.tool} is connected already, and the same key works here.</p>
      <Steps items={shared.steps} />
      <Links items={shared.links} />
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={onAnother}>Use another key</Button>
        <Button kind="main" busy={busy} busyLabel="Checking the key…" onClick={() => void run(async () => go(await call("connect", { body: { kind: tool.kind, route: "direct", sharedKey: true } })))}>Use this key</Button>
      </div>
      <Shares tool={tool} route="direct" />
    </Step>
  );
}
