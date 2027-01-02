import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ScreenProps } from "../../core/module.ts";
import { Link } from "react-router";
import { call } from "../../web/api.ts";
import { Form, SelectField } from "../../web/form.tsx";
import { day, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, ErrorNote, LateNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { Missing, PickActivity } from "./activity.tsx";
import { Access, Connect, Shares, type Start } from "./connect.tsx";
import { Notices } from "./channels.tsx";
import { CopyOut, isInUse, useCopy } from "./copy-out.tsx";
import { Disconnect } from "./disconnect.tsx";
import { PickFields } from "./fields.tsx";
import { LOGO } from "./logos.ts";
import { output, type Body, type Connection, type ToolShown } from "./output.ts";
import { Rejected } from "./rejected.tsx";
import { oftenWords, SyncChoices } from "./syncing.tsx";
import { asRunning, choiceWords, bringsData, chatOf, GROUPS, isAsked, isRunning, isUploadedCalls, readsSheets, secretWord, SIGN } from "./words.ts";

const POLL_MS = 3000;
type Open = { kind: ToolShown["kind"]; what: "disconnect" | "delete" | "rejected" | "activity" | "fields" | "syncing" | Start };

/** Asks again every few seconds while something is loading, and not while nobody is looking. */
function useFresh(first: Body, waiting: boolean) {
  const [state, setState] = useState<{ body: Body; failure: boolean; busy: boolean }>({ body: first, failure: false, busy: false });
  const newest = useRef(0);
  const asking = useRef(0);
  /** The answer that was asked for last wins, so an older one can't bring back what just changed. */
  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    asking.current++;
    setState((old) => ({ ...old, busy: true }));
    try {
      const body = output.parse((await call("module", { params: { name: "connections" } })).body);
      if (mine === newest.current) setState({ body, failure: false, busy: false });
    } catch {
      // Shown above what is already on the page, with a button to try again.
      if (mine === newest.current) setState((old) => ({ ...old, failure: true, busy: false }));
    } finally {
      asking.current--;
    }
  }, []);
  const on = waiting || state.body.tools.some(({ connection }) => isRunning(connection));
  useEffect(() => {
    if (!on) return;
    const look = () => { if (document.visibilityState === "visible" && asking.current === 0) void refresh(); };
    const timer = setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [on, refresh]);
  return { ...state, refresh };
}

export default function Screen({ body: first, sample }: ScreenProps<Body>) {
  const { isOwner } = useSignedIn();
  const [open, setOpen] = useState<Open | null>(null);
  const [waiting, setWaiting] = useState(false);
  const { body, failure, busy, refresh } = useFresh(first, waiting);

  const copy = useCopy();

  const { tools } = body;
  const opened = open && tools.find((tool) => tool.kind === open.kind);
  // What needs someone comes first. Within that, the order stays the same.
  const used = tools.filter((tool) => tool.connection).sort((a, b) => urgency(a) - urgency(b));
  const waits = used.filter((tool) => urgency(tool) < 2).length;
  const act = (kind: ToolShown["kind"]) => (what: Open["what"]) => setOpen({ kind, what });
  const close = () => { setOpen(null); setWaiting(false); };
  return (
    <>
      <Progress tools={tools} />
      {failure && (
        <LateNote title="This may be out of date.">
          We couldn't refresh this page, so you're seeing the last version we got.{" "}
          <Button onClick={() => void refresh()} busy={busy} busyLabel="Trying again…">Try again</Button>
        </LateNote>
      )}
      {!isOwner && <p className="page-note">You can see everything here. Only an owner can connect, change or disconnect a tool.</p>}
      {sample && tools.every((tool) => tool.connection === null) && (
        <p className="page-note">The numbers on other pages come from the sample company, which needs no tools. What you connect here is your own. You can remove the sample at any time.</p>
      )}
      {used.length > 0 && (
        <Section title="Connected" note={`${plural(used.length, "tool")}.${waits > 0 ? ` ${waits === 1 ? "One needs" : `${waits} need`} a look.` : ""}`}>
          <ul className="tools-used">{used.map((tool) => <li key={tool.kind}><Used tool={tool} act={act(tool.kind)} refresh={refresh} /></li>)}</ul>
        </Section>
      )}
      {isInUse(copy) && <CopyOut copy={copy} />}
      <Gallery tools={tools.filter((tool) => !tool.connection)} more={used.length > 0} act={act} refresh={refresh} />
      {!isInUse(copy) && <CopyOut copy={copy} />}
      <WhoSees />

      {open && opened && (
        open.what === "disconnect" || open.what === "delete" ? <Disconnect tool={opened} startWith={open.what === "delete" ? "delete" : "keep"} onClose={close} refresh={refresh} />
        : open.what === "rejected" ? <Rejected id={opened.connection!.id} sheet={opened.connection!.sheet !== null} onClose={close} />
        : open.what === "activity" ? <PickActivity tool={opened} activity={opened.connection!.activity!} onClose={close} refresh={refresh} />
        : open.what === "syncing" ? <SyncChoices tool={opened} onClose={close} refresh={refresh} />
        : open.what === "fields" ? <PickFields tool={opened} onClose={close} refresh={refresh} />
        : <Connect tool={opened} start={open.what} onClose={close} refresh={refresh} wait={setWaiting} />
      )}
    </>
  );
}

/** Says for a screen reader what is loading, only when that changes. */
function Progress({ tools }: { tools: ToolShown[] }) {
  const before = useRef(new Set<string>());
  const running = new Set(tools.filter((tool) => isRunning(tool.connection)).map((tool) => tool.kind as string));
  const [said, say] = useState("");
  const now = tools.filter((tool) => running.has(tool.kind)).map(asRunning).join(" ");
  const names = [...running].join(" ");
  useEffect(() => {
    const done = tools.filter((tool) => before.current.has(tool.kind) && !running.has(tool.kind));
    before.current = running;
    say([...done.map((tool) => `${tool.title} has finished.`), now].join(" ").trim());
    // The rest changes only together with these two.
  }, [names, now]);
  return <p role="status" className="hidden">{said}</p>;
}

const STATE: Record<Connection["state"], readonly ["good" | "warn" | "bad" | "plain", string]> = {
  connected: ["good", "Connected"], needs_choice: ["warn", "One step left"],
  needs_file: ["warn", "Waiting for a file"], needs_attention: ["bad", "Needs attention"], disconnected: ["plain", "Disconnected"],
};

/** Lower comes first: broken, then waiting for a step or late, then all that is well. */
function urgency({ connection }: ToolShown): number {
  if (connection?.state === "needs_attention") return 0;
  return connection?.state === "needs_choice" || connection?.state === "needs_file" || connection?.late ? 1 : 2;
}

type ToolProps = { tool: ToolShown; act: (what: Open["what"]) => void; refresh: () => Promise<void> };

/** The name of a tool. An address that ends in its kind, such as #hubspot, leads here. */
function Name({ tool, id, as: As }: { tool: ToolShown; id: string; as: "h3" | "h4" }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (location.hash !== `#${tool.kind}`) return;
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: "center" });
  }, [tool.kind]);
  return <As id={id} ref={heading} tabIndex={-1}>{tool.title}</As>;
}

/** Every tool that isn't connected, by what it is for. */
function Gallery({ tools, more, act, refresh }: { tools: ToolShown[]; more: boolean; act: (kind: ToolShown["kind"]) => ToolProps["act"]; refresh: ToolProps["refresh"] }) {
  const [search, setSearch] = useState("");
  const looked = search.trim().toLowerCase();
  const groups = GROUPS.map(({ title, kinds }) => ({
    title, found: kinds.flatMap((kind) => tools.filter((tool) => tool.kind === kind)).filter((tool) => [title, tool.title, tool.description, tool.brings].some((text) => text.toLowerCase().includes(looked))),
  })).filter(({ found }) => found.length > 0);
  const count = groups.reduce((sum, { found }) => sum + found.length, 0);
  if (tools.length === 0) return null;
  return (
    <Section open title={more ? "More tools you can connect" : "Tools you can connect"} note="Start with your CRM: most numbers come from it." aside={(
      <div className="tool-search"><Icon name="search" size={16} /><input type="search" aria-label="Find a tool" placeholder="Find a tool" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
    )}>
      <p role="status" className="hidden">{looked && plural(count, "tool")}</p>
      {count === 0 && <p className="muted">No tool here matches “{search.trim()}”. A file from any tool works too: look for “file”.</p>}
      <div className="tool-groups">
        {groups.map(({ title, found }) => (
          <div key={title} className="tool-group">
            <h3>{title}</h3>
            <ul className="gallery">{found.map((tool) => <li key={tool.kind}><Offer tool={tool} act={act(tool.kind)} refresh={refresh} /></li>)}</ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** An owner reads what it shares in the dialog, right before connecting. */
function Offer({ tool, act, refresh }: ToolProps) {
  const { isOwner } = useSignedIn();
  const id = useId();
  return (
    <section id={tool.kind} aria-labelledby={id} className="offer">
      <div className="offer-head">
        <span className="tile">{LOGO[tool.kind] ? <img className="logo" src={LOGO[tool.kind]} alt="" width={20} height={20} /> : <Icon name={SIGN[tool.kind]} size={20} />}</span>
        <Name tool={tool} id={id} as="h4" />
      </div>
      <div className="offer-main">
        <p>{tool.description}</p>
        {!isOwner && <Shares tool={tool} route={tool.routes[0]!.route} />}
      </div>
      {isOwner && <Actions tool={tool} act={act} refresh={refresh} />}
    </section>
  );
}

function Used({ tool, act, refresh }: ToolProps) {
  const { isOwner } = useSignedIn();
  const id = useId();
  const [managing, setManaging] = useState(false);
  const connection = tool.connection!;
  const deleting = connection.state === "disconnected" && isRunning(connection);
  const [tone, word] = deleting ? ["warn", "Deleting its data"] as const
    : connection.state === "connected" && connection.route === "csv" ? ["good", "Uses your file"] as const : STATE[connection.state];
  const mayChange = isOwner && !deleting;
  const shared = (
    <details className="more">
      <summary>What is shared, and who sees it</summary>
      <Access tool={tool} route={connection.route} />
    </details>
  );
  return (
    <section id={tool.kind} aria-labelledby={id} className="tool">
      <span className="tile">{LOGO[tool.kind] ? <img className="logo" src={LOGO[tool.kind]} alt="" width={20} height={20} /> : <Icon name={SIGN[tool.kind]} size={20} />}</span>
      <div className="tool-main">
        <div className="tool-name">
          <Name tool={tool} id={id} as="h3" />
          <Tag tone={tone}>{word}</Tag>
          {connection.late && <Tag tone="warn">Late</Tag>}
        </div>
        <Updated tool={tool} />
        <State tool={tool} connection={connection} deleting={deleting} act={act} />
        {mayChange && connection.channels && <Notices id={connection.id} channels={connection.channels} refresh={refresh} />}
        {!(mayChange && !isUploadedCalls(tool)) && shared}
      </div>
      {mayChange && (isUploadedCalls(tool)
        ? <div className="actions"><Button kind="quiet" label={`Delete its data: ${tool.title}`} onClick={() => act("delete")}>Delete its data</Button></div>
        : (
          <Actions tool={tool} act={act} refresh={refresh} managing={managing} manage={() => setManaging(!managing)}>
            {connection.reloadDays !== null && <ReadAgain kind={tool.kind} title={tool.title} id={connection.id} days={connection.reloadDays} refresh={refresh} />}
            {shared}
          </Actions>
        ))}
    </section>
  );
}

function Updated({ tool }: { tool: ToolShown }) {
  const { workspace } = useSignedIn();
  const { connection } = tool;
  if (!connection || !bringsData(tool) || isAsked(tool)) return null;
  if (!connection.lastOkAt) return connection.state === "connected" && !isRunning(connection) ? <span className="muted">Nothing loaded yet</span> : null;
  return <span className="muted">{connection.route === "csv" ? "Last upload" : "Last updated"} {when(connection.lastOkAt, workspace.timeZone)}</span>;
}

/** What it shares now, what is loading, and anything that went wrong. */
function State({ tool, connection, deleting, act }: { tool: ToolShown; connection: Connection; deleting: boolean; act: ToolProps["act"] }) {
  const { isOwner, workspace } = useSignedIn();
  const { sync, problem, state, missing, activity, fields, often, leftOut } = connection;
  const copied = activity?.filter((one) => one.chosen).map((one) => one.label);
  const written = activity?.filter((one) => one.chosen && one.text).map((one) => one.label) ?? [];
  if (deleting) return <p>Everything that came from {tool.title} is being deleted. This can take a few minutes, and you can leave this page. After that, you can connect it again.</p>;
  return (
    <>
      {(connection.choice || connection.sheet || connection.email || connection.newestDay || copied || often && often.hours !== null || (fields?.names.length ?? 0) > 0) && (
        <dl className="tool-facts">
          {connection.choice && <div><dt>{choiceWords(tool).label}</dt><dd>{connection.choice}</dd></div>}
          {connection.choice && connection.brandWords && <div><dt>Your own names</dt><dd>{connection.brandWords.join(", ")}</dd></div>}
          {copied && <div><dt>Activity it copies</dt><dd>{copied.length > 0 ? copied.join(", ") : "None"}</dd></div>}
          {written.length > 0 && <div><dt>What was written, for Ask</dt><dd>{written.join(", ")}</dd></div>}
          {often && often.hours !== null && <div><dt>Syncs</dt><dd>{oftenWords(often.hours)}{often.next && `, next about ${when(often.next, workspace.timeZone)}`}</dd></div>}
          {fields && fields.names.length > 0 && <div><dt>Fields of your own</dt><dd>{fields.names.join(", ")}</dd></div>}
          {connection.sheet && <div><dt>Google Sheet</dt><dd>{connection.sheet.name}, tab {connection.sheet.tab}</dd></div>}
          {connection.email && <div><dt>Service account</dt><dd>{connection.email}</dd></div>}
          {connection.newestDay && <div><dt>Newest day</dt><dd>{day(connection.newestDay.day)}</dd></div>}
        </dl>
      )}
      {!problem && connection.newestDay?.stopped && (
        <LateNote title="Updates work, but no new days come in.">
          {tool.title} has sent nothing newer than {day(connection.newestDay.day)}. Look there: if it has newer days, press Sync now. If it has none either, check that it still measures your website. After a quiet time, this note goes away with the next new day.
        </LateNote>
      )}
      {problem && <LateNote title={problem.what}>{problem.next}</LateNote>}
      {state === "needs_choice" && <p>{readsSheets(tool) ? "The key works. Pick the sheet, and loading starts." : choiceWords(tool).left}{connection.route === "csv" && " Until then, your file stays in use."}</p>}
      {leftOut.map((one) => <p key={one}>{one.replace(" An owner chose that under Connections.", "").replace(" That is under Connections.", "")}</p>)}
      {state === "needs_file" && <p>No file has been read yet.</p>}
      {state === "disconnected" && !problem && <p>What it brought before is still here. Nothing new comes in.</p>}
      {sync?.status === "running" && <Loading sync={sync} first={connection.lastOkAt === null} />}
      {!problem && state === "connected" && sync?.status === "failed" && <LateNote title="The last update didn't finish.">{sync.missing ?? "Nothing that was here before is lost."}</LateNote>}
      {missing && !problem && <Missing missing={missing} />}
      {fields?.gone && !problem && <LateNote title="A field you picked can't be read any more.">It was deleted or renamed in {tool.title}, or the key may not see it. Everything else comes in. {isOwner ? "Open Manage, then Choose fields, and pick another one." : "An owner can pick another one."}</LateNote>}
      {sync?.status === "partial" && state !== "disconnected" && (
        <LateNote title="Some of the last update is missing.">
          {sync.missing} {sync.rowsSkipped > 0 && `${plural(sync.rowsSkipped, "record was", "records were")} left out.`}{" "}
          {(connection.route === "csv" || connection.sheet) && isOwner && <Button onClick={() => act("rejected")}>See which rows, and why</Button>}
        </LateNote>
      )}
    </>
  );
}

const CHOICES = [5, 14, 30, 60, 90];

/** Tools add to days that are over. How far back that goes differs from company to company. */
function ReadAgain({ kind, title, id, days, refresh }: { kind: string; title: string; id: string; days: number; refresh: () => Promise<void> }) {
  const { say } = useSignedIn();
  const options = [...new Set([...CHOICES, days])].sort((a, b) => a - b).map((one) => ({ value: String(one), label: one === (kind === "google_ads" ? 30 : CHOICES[0]) ? `${one} days (standard)` : `${one} days` }));
  return (
    <details className="more">
      <summary>Data that arrives late: the last {days} days are read again</summary>
      <Form submit="Save" busyLabel="Saving…" onSubmit={async (read) => {
        const chosen = Number(read("days"));
        await call("reloadDays", { params: { id }, body: { days: chosen } });
        await refresh();
        say(`From the next update on, ${title} is read again for the last ${chosen} days.`);
      }}>
        <SelectField name="days" label={`Days of ${title} to read again`} options={options} value={String(days)}
          hint="Pick more if your key actions are often counted days after the visit. Each update then takes a little longer." />
      </Form>
    </details>
  );
}

function Loading({ sync, first }: { sync: NonNullable<Connection["sync"]>; first: boolean }) {
  return (
    <div className="loading">
      <p><strong>{first ? "Loading for the first time" : "Updating now"}</strong>{sync.rowsIn > 0 && `, ${plural(sync.rowsIn, "record")} so far`}</p>
      <ul>
        {sync.progress.map((part) => <li key={part.object}><Tag tone={part.done ? "good" : "plain"}>{part.label}: {part.done ? "done" : "to do"}</Tag></li>)}
      </ul>
      {first && <p className="muted">A large account can take an hour. You can use Groundroot meanwhile, or close it.</p>}
    </div>
  );
}

const instead = (tool: ToolShown, route: "direct" | "csv") => (route === "csv" ? "Use a file instead" : readsSheets(tool) ? "Read a Google Sheet" : "Use a key instead");

/** The one thing to do next. The rest, which few people need, waits behind Manage. */
function Actions({ tool, act, refresh, managing = false, manage, children }: ToolProps & { managing?: boolean; manage?: () => void; children?: ReactNode }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [stopping, setStopping] = useState(false);
  const { connection, routes, title } = tool;
  const route = connection?.route ?? routes[0]!.route;
  const begin = (way: typeof route): Start => ({ step: way === "direct" ? "paste" : "file" });
  const id = { id: connection?.id ?? "" };
  const state = connection?.state;
  const loading = isRunning(connection);
  const { change, pick } = choiceWords(tool);
  const sheet = readsSheets(tool) && route === "direct";

  const connect = (label: string) => <Button kind={connection ? "main" : "plain"} label={`${label}: ${title}`} onClick={() => act(begin(route))}>{label}</Button>;
  const main = !connection ? connect(route === "csv" ? "Upload a file" : "Connect")
    : state === "needs_choice" && readsSheets(tool) ? <Button kind="main" label={`Pick the sheet: ${title}`} onClick={() => act({ step: "sheet" })}>Pick the sheet</Button>
    : state === "needs_choice" ? <Button kind="main" label={`${pick}: ${title}`} onClick={() => act({ step: "choose" })}>{pick}</Button>
    : state === "needs_file" ? connect("Upload a file")
    : state === "needs_attention" && !sheet ? connect(route === "csv" ? "Upload a file" : "Connect again")
    : state === "disconnected" ? connect(route === "csv" ? "Upload a file" : "Connect again")
    : route === "csv" ? <Button label={`Upload a newer file: ${title}`} onClick={() => act({ step: "file" })}>Upload a newer file</Button>
    : isAsked(tool) ? <Link className="button" to="/m/signals/answers">Open AI answers</Link>
    : !bringsData(tool) ? <Button busy={busy} busyLabel="Sending…" onClick={() => void run(async () => { await call("sendTestNote", { params: id }); say(`Sent. Look in the channel you picked in ${chatOf(tool)}.`); })}>Send a test note</Button>
    : <Button busy={busy || loading} busyLabel="Updating…" label={`Sync now: ${title}`} onClick={() => void run(async () => { await call("syncNow", { params: id }); await refresh(); })}>Sync now</Button>;

  // Nothing about where the data comes from may change while it is coming in.
  const others = loading ? [] : routes.filter((way) => way.route !== route || state === "needs_choice" && way.route === "csv");
  const rest = (
    <>
      {(state === "connected" || state === "needs_attention") && (tool.choice?.what === "steps" || connection!.choice && (connection!.email || connection!.channels) || isAsked(tool)) && !loading && <Button kind="quiet" label={`${change}: ${title}`} onClick={() => act({ step: "choose" })}>{change}</Button>}
      {sheet && (state === "connected" || state === "needs_attention") && !loading && <Button kind="quiet" label={`Change the sheet: ${title}`} onClick={() => act({ step: "sheet" })}>Change the sheet</Button>}
      {state === "connected" && connection!.activity && <Button kind="quiet" label={`Choose activity: ${title}`} onClick={() => act("activity")}>Choose activity</Button>}
      {(state === "connected" || state === "needs_attention") && connection!.often && <Button kind="quiet" label={`Sync settings: ${title}`} onClick={() => act("syncing")}>Sync settings</Button>}
      {state === "connected" && connection!.fields && <Button kind="quiet" label={`Choose fields: ${title}`} onClick={() => act("fields")}>Choose fields</Button>}
      {(state === "connected" || sheet && state === "needs_attention") && route === "direct" && !loading && <Button kind="quiet" label={`Replace the ${secretWord(tool)}: ${title}`} onClick={() => act({ step: "paste" })}>Replace the {secretWord(tool)}</Button>}
      {others.map((way) => <Button key={way.route} kind="quiet" label={`${instead(tool, way.route)}: ${title}`} onClick={() => act(begin(way.route))}>{instead(tool, way.route)}</Button>)}
      {state === "needs_file" && <Button kind="quiet" label={`Stop connecting ${title}`} onClick={() => setStopping(true)}>Stop</Button>}
      {(state === "connected" || state === "needs_attention" || state === "needs_choice") && <Button kind="quiet" label={`Disconnect ${title}`} onClick={() => act("disconnect")}>Disconnect</Button>}
      {state === "disconnected" && bringsData(tool) && <Button kind="quiet" label={`Delete its data: ${title}`} onClick={() => act("delete")}>Delete its data</Button>}
    </>
  );
  return (
    <>
      <div className="actions">
        {main}
        {manage ? <Button kind="quiet" label={`Manage: ${title}`} expanded={managing} onClick={manage}>Manage<Icon name="more" size={16} /></Button> : rest}
      </div>
      {failure && <ErrorNote failure={failure} />}
      {managing && <div className="tool-manage"><div className="actions">{rest}</div>{children}</div>}
      {stopping && (
        <Confirm title={`Stop connecting ${title}?`} yes="Stop" busyLabel="Stopping…" onClose={() => setStopping(false)} onYes={async () => {
          try { await call("disconnect", { params: id, query: { data: "keep" } }); } finally { await refresh(); }
        }}>
          <p>Nothing you already have is deleted. You can start again at any time.</p>
        </Confirm>
      )}
    </>
  );
}

/** Every company that touches the data, in one place. */
function WhoSees() {
  return (
    <Section title="Who sees your data" id="who" note="Every company between a tool and this page.">
      <dl className="facts">
        <div><dt>Cloudflare</dt><dd>Everything. Groundroot and its database run in your own account there.</dd></div>
        <div><dt>The tools themselves</dt><dd>HubSpot, Salesforce, Attio, Pipedrive, Google, Fireflies, Fathom, Zoom, Granola, PostHog, Slack and Microsoft have the data already, and see that Groundroot asks for it. Slack and Microsoft get the notes you ask for, if you connect Slack or Teams. If you connect Slack's channels, each also gets one notice. The data comes straight from them to you, with no other company in between.</dd></div>
        <div><dt>AI</dt><dd>No company that makes AI models gets any of your data. Cloudflare runs the models in your own account. Only if an owner connects OpenAI, Anthropic or Perplexity and switches it on does that company get something: the questions on your list under AI answers, and nothing with them. With a tool for calls and the Voices page, its AI reads each new call once. With a calendar and the Accounts page, it gets a company's deal and up to three quotes for each meeting brief. With Slack channels, it reads the kept sentences once, at night. When you pick a website for Search Console, it reads its public home page to suggest your names.</dd></div>
        <div><dt>Groundroot's makers</dt><dd>Nothing.</dd></div>
      </dl>
    </Section>
  );
}

