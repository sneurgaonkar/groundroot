// Connecting a tool, one calm step at a time, in one dialog.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, PasswordField } from "../../web/form.tsx";
import { Button, Dialog, Empty, ErrorNote, LateNote, Load } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import type { Returns } from "../../core/contract.ts";
import type { Body, ToolShown } from "./output.ts";
import { Upload } from "./upload.tsx";
import { siteWord } from "./words.ts";

export type Start =
  | { step: "key"; /** Only change the key, then close. */ only?: boolean }
  | { step: "explain" | "paste" | "choose" | "file" }
  | { step: "sign_in"; url?: string; /** They have just come back from signing in. */ back?: boolean };
type Next = Returns<"connect">;

type Props = { tool: ToolShown; platform: Body["platform"]; start: Start; onClose: () => void; refresh: () => Promise<void>; wait: (on: boolean) => void };
export function Connect({ tool, platform, start, onClose, refresh, wait }: Props) {
  const { say } = useSignedIn();
  // Signing in this way needs the platform's key once, before the first tool.
  const first = (step: Start): Start => (step.step === "explain" && !platform.saved ? { step: "key" } : step);
  const [at, setAt] = useState<Start>(() => first(start));
  const [id, setId] = useState(tool.connection?.id ?? "");

  const go = useCallback(async (next: Next) => {
    setId(next.id);
    await refresh();
    if (next.next === "choose") setAt({ step: "choose" });
    else if (next.next === "sign_in") setAt({ step: "sign_in", url: next.url });
    else {
      say(next.next === "syncing" ? `${tool.title} is connected and loading. You can use Groundroot meanwhile.` : tool.uploads.length === 0 ? `${tool.title} is connected. Send a test note to try it.` : "Saved.");
      onClose();
    }
  }, [refresh, say, onClose, tool]);

  const title = at.step === "key" && at.only ? `Replace the ${platform.name} key` : at.step === "choose" ? tool.choice!.title : at.step === "file" ? `Upload a file: ${tool.title}` : `Connect ${tool.title}`;
  return (
    <Dialog title={title} onClose={onClose}>
      {at.step === "key" && <PlatformKey platform={platform} only={at.only} onClose={onClose} onSaved={async () => {
        await refresh();
        if (at.only) { say(`The new ${platform.name} key is saved.`); onClose(); } else setAt({ step: "explain" });
      }} />}
      {at.step === "explain" && <Explain tool={tool} platform={platform} onClose={onClose} go={go} />}
      {at.step === "sign_in" && <SignIn key={at.url} tool={tool} id={id} url={at.url} back={at.back} go={go} />}
      {at.step === "choose" && <Choose tool={tool} id={id} go={go} onClose={onClose} />}
      {at.step === "paste" && <Paste tool={tool} go={go} onClose={onClose} />}
      {at.step === "file" && <Upload tool={tool} refresh={refresh} wait={wait} onClose={onClose} />}
    </Dialog>
  );
}

/** Each step starts with a heading that takes focus, so that a screen reader and the keyboard follow along. */
export function Step({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    heading.current?.closest("dialog")?.scrollTo(0, 0);
  }, []);
  return <div className="stack"><h3 ref={heading} tabIndex={-1}>{title}</h3>{children}</div>;
}
export const Steps = ({ items }: { items: string[] }) => <ol className="steps">{items.map((item) => <li key={item}>{item}</li>)}</ol>;
const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}<span className="hidden"> (opens a new tab)</span></a>;

/** What a tool shares by one way of connecting, and every company that sees it. */
export function Access({ tool, route }: { tool: ToolShown; route: string }) {
  const access = tool.connection?.route === route ? tool.connection.access : tool.routes.find((way) => way.route === route)!.access;
  const brings = tool.uploads.length > 0;
  return (
    <div className="stack access">
      {access.reads.length > 0 && <div><h3>{brings ? "What Groundroot reads" : "What Groundroot uses"}</h3><ul>{access.reads.map((item) => <li key={item}>{item}</li>)}</ul></div>}
      {access.wider && <div><h3>What the permission also allows</h3><p>{access.wider}</p></div>}
      <p>{brings ? "Groundroot only reads. It has its own short list of what it may ask for, and refuses everything else." : "Groundroot only posts its own notes, and only to the channel you pick. It refuses everything else."}</p>
      {access.passesThrough.length > 0 && <div><h3>Who sees it on the way</h3><ul>{access.passesThrough.map((item) => <li key={item.name}><strong>{item.name}:</strong> {item.sees}</li>)}</ul></div>}
    </div>
  );
}

function PlatformKey({ platform, only, onSaved, onClose }: { platform: Body["platform"]; only?: boolean; onSaved: () => Promise<void>; onClose: () => void }) {
  return (
    <Step title={only ? "Paste the new key" : "First, a key. You do this once."}>
      <p>{platform.why}</p>
      <Steps items={platform.steps} />
      <p><Out to={platform.link}>Open {platform.name}</Out></p>
      <Form submit={only ? "Save" : "Save and continue"} busyLabel="Checking the key…" onCancel={onClose} onSubmit={async (read) => {
        const key = read("key").trim();
        if (!key) throw checkFields({ key: "Paste the key." });
        await call("savePlatformKey", { body: { key } });
        await onSaved();
      }}>
        <PasswordField name="key" label={`${platform.name} key`} isNew hint="It is encrypted before it is saved, and never shown again." />
      </Form>
    </Step>
  );
}

function Explain({ tool, platform, onClose, go }: { tool: ToolShown; platform: Body["platform"]; onClose: () => void; go: (next: Next) => Promise<void> }) {
  const { busy, failure, run } = useAction();
  return (
    <Step title="Before you sign in">
      <p>The sign-in page opens in a new tab. It will say <strong>{platform.name}</strong>, not Groundroot. That's right: {platform.why}</p>
      <Access tool={tool} route="platform" />
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="main" busy={busy} busyLabel="Getting the sign-in page…" onClick={() => void run(async () => go(await call("connect", { body: { kind: tool.kind, route: "platform" } })))}>Continue</Button>
      </div>
    </Step>
  );
}

/** How long the platform keeps a sign-in link open. */
const LINK_MINUTES = 10;

function SignIn({ tool, id, url, back, go }: { tool: ToolShown; id: string; url?: string; back?: boolean; go: (next: Next) => Promise<void> }) {
  const { busy, failure, run } = useAction();
  const fresh = useAction();
  const [opened, setOpened] = useState(false);
  const finish = useCallback(() => run(async () => go(await call("finishSignIn", { params: { id } }))), [run, go, id]);
  // Whoever comes back to this tab has most likely signed in, so look before they ask.
  const quiet = useRef(false);
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    if (back) void finish();
  }, [back, finish]);
  useEffect(() => {
    if (!opened) return;
    const look = () => {
      if (document.visibilityState !== "visible" || quiet.current) return;
      quiet.current = true;
      setSilent(true);
      void finish().finally(() => { quiet.current = false; });
    };
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [opened, finish]);

  const [old, setOld] = useState(false);
  useEffect(() => {
    if (!url) return;
    const timer = setTimeout(() => setOld(true), LINK_MINUTES * 60_000);
    return () => clearTimeout(timer);
  }, [url]);

  const expired = failure?.code === "sign_in_expired" || old;
  // "Not finished yet" is no surprise to someone who only looked back here.
  const shown = failure && !(silent && failure.code === "sign_in_waiting") ? failure : null;
  const known = url && !expired;
  return (
    <Step title={back ? "Checking your sign-in" : known ? "Sign in, then come back here" : "Finish signing in"}>
      {known ? (
        <>
          <p>Sign in with the account that can see your company's data, and allow what it asks. This page waits for you.</p>
          <p><a className={opened ? "button plain" : "button main"} href={url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>Open the {tool.title} sign-in page<span className="hidden"> (opens a new tab)</span></a></p>
          <p className="muted">The link works for about {LINK_MINUTES} minutes.</p>
        </>
      ) : old && !failure ? <p role="status">That link has expired, because it works for about {LINK_MINUTES} minutes. Get a new one. If you have signed in already, just continue.</p>
        : !back && !expired && <p>If you finished signing in, continue. If you closed that page, get a new link.</p>}
      {shown && <ErrorNote failure={shown} />}
      {fresh.failure && <ErrorNote failure={fresh.failure} />}
      <div className="actions">
        <Button busy={fresh.busy} busyLabel="Getting a new link…" kind={expired ? "main" : "plain"} onClick={() => void fresh.run(async () => go(await call("connect", { body: { kind: tool.kind, route: "platform" } })))}>Get a new link</Button>
        <Button kind={!expired && (opened || !known) ? "main" : "plain"} busy={busy} busyLabel="Checking…" onClick={() => { setSilent(false); void finish(); }}>I've signed in, continue</Button>
      </div>
    </Step>
  );
}

const MANY = 10;
function Choose({ tool, id, go, onClose }: { tool: ToolShown; id: string; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const list = useLoad("connectionChoices", { params: { id } });
  return (
    <Step title={tool.choice!.asksBrandWords ? "Pick one, and tell us your names" : "Pick one"}>
      <p>{tool.choice!.help}</p>
      <Load from={list} name="the list" rows={3}>
        {({ choices }) => choices.length === 0
          ? <Empty title={`This account has no ${siteWord(tool)}`} action={<Button onClick={onClose}>Close</Button>}>Sign in again with the account that can see it, or ask whoever manages {tool.title} to give you access.</Empty>
          : <ChooseForm tool={tool} id={id} choices={choices} go={go} onClose={onClose} />}
      </Load>
    </Step>
  );
}

function ChooseForm({ tool, id, choices, go, onClose }: { tool: ToolShown; id: string; choices: Returns<"connectionChoices">["choices"]; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const word = siteWord(tool);
  const now = tool.connection?.choice ?? null;
  const [picked, setPicked] = useState(choices.length === 1 ? choices[0]!.id : choices.find((choice) => choice.label === now)?.id ?? "");
  const [search, setSearch] = useState("");
  const name = useId();
  const found = choices.filter((choice) => choice.id === picked || choice.label.toLowerCase().includes(search.trim().toLowerCase()));
  // Another website's daily numbers would mix with these. Slack keeps none.
  const replaces = now !== null && tool.uploads.length > 0 && picked !== "" && choices.find((choice) => choice.id === picked)?.label !== now;
  return (
    <Form submit={replaces ? "Switch and replace the numbers" : "Save"} busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
      if (!picked) throw new ApiFailure("nothing_picked", `No ${word} is picked yet.`, "Pick one from the list, then save.");
      const brandWords = read("brandWords").split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
      if (tool.choice!.asksBrandWords && brandWords.length === 0) throw checkFields({ brandWords: "Enter at least one, such as your company's name." });
      await go(await call("choose", { params: { id }, body: { choiceId: picked, ...(tool.choice!.asksBrandWords && { brandWords }) } }));
    }}>
      {choices.length > MANY && <Field name="search" label={`Find a ${word}`} value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" hint={`${found.length} of ${choices.length} shown.`} />}
      <fieldset className="field">
        <legend>{word === "channel" ? "Channels" : "Websites"}</legend>
        <div className="choices">
          {found.map((choice) => <label key={choice.id} className="check"><input type="radio" name={name} value={choice.id} checked={choice.id === picked} onChange={() => setPicked(choice.id)} />{choice.label}</label>)}
        </div>
      </fieldset>
      {tool.choice!.asksBrandWords && <Field name="brandWords" label="Your own names" defaultValue={tool.connection?.brandWords?.join(", ")} hint="Separate them with commas, such as harbor lane, harborlane. Searches with one of them count as people who already know you." />}
      {replaces && <LateNote title={`This replaces the numbers of ${now}.`}>All daily numbers from {tool.title} so far are deleted, so that two websites never mix. Then the numbers of the new one load.</LateNote>}
    </Form>
  );
}

function Paste({ tool, go, onClose }: { tool: ToolShown; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const way = tool.routes.find((item) => item.route === "direct")!;
  const { label, help, link } = way.needsKey!;
  return (
    <Step title="Make a key, then paste it">
      <p>{way.how}</p>
      <Steps items={help.split("\n")} />
      {link && <p><Out to={link}>See the steps with pictures at {tool.title}</Out></p>}
      <Form submit="Connect" busyLabel="Checking the key…" onCancel={onClose} onSubmit={async (read) => {
        const key = read("key").trim();
        if (!key) throw checkFields({ key: "Paste the key." });
        await go(await call("connect", { body: { kind: tool.kind, route: "direct", key } }));
      }}>
        <PasswordField name="key" label={label} isNew hint="It is encrypted before it is saved, and never shown again." />
      </Form>
      <details className="more"><summary>What it shares, and who sees it</summary><Access tool={tool} route="direct" /></details>
    </Step>
  );
}
