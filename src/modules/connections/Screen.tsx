import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { call } from "../../web/api.ts";
import { plural, when } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, LateNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { Access, Connect, type Start } from "./connect.tsx";
import { Disconnect } from "./disconnect.tsx";
import { output, type Body, type Connection, type ToolShown } from "./output.ts";
import { Rejected } from "./rejected.tsx";
import { asRunning, isRunning, siteWord } from "./words.ts";

const POLL_MS = 3000;
type Open = { kind: ToolShown["kind"]; what: "disconnect" | "delete" | "rejected" | Start };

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
  const [query, setQuery] = useSearchParams();
  const back = query.get("signed-in");
  useEffect(() => {
    // The tab that someone lands on after signing in carries on from there.
    if (!back) return;
    const tool = body.tools.find((item) => item.connection?.id === back);
    if (tool && isOwner) setOpen({ kind: tool.kind, what: { step: "sign_in", back: true } });
    setQuery({}, { replace: true });
  }, [back, body, isOwner, setQuery]);

  const { platform, tools } = body;
  const opened = open && tools.find((tool) => tool.kind === open.kind);
  const close = () => { setOpen(null); setWaiting(false); };
  const usesPlatform = tools.some((tool) => tool.routes.some((way) => way.route === "platform"));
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
      {tools.map((tool) => <Tool key={tool.kind} tool={tool} act={(what) => setOpen({ kind: tool.kind, what })} refresh={refresh} />)}
      {usesPlatform && <WhoSees platform={platform} act={() => setOpen({ kind: tools[0]!.kind, what: { step: "key", only: true } })} />}

      {open && opened && (
        open.what === "disconnect" || open.what === "delete" ? <Disconnect tool={opened} startWith={open.what === "delete" ? "delete" : "keep"} onClose={close} refresh={refresh} />
        : open.what === "rejected" ? <Rejected id={opened.connection!.id} onClose={close} />
        : <Connect tool={opened} platform={platform} start={open.what} onClose={close} refresh={refresh} wait={setWaiting} />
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
  connected: ["good", "Connected"], needs_sign_in: ["warn", "Sign-in not finished"], needs_choice: ["warn", "One step left"],
  needs_file: ["warn", "Waiting for a file"], needs_attention: ["bad", "Needs attention"], disconnected: ["plain", "Disconnected"],
};

type ToolProps = { tool: ToolShown; act: (what: Open["what"]) => void; refresh: () => Promise<void> };
function Tool({ tool, act, refresh }: ToolProps) {
  const { isOwner } = useSignedIn();
  const { connection } = tool;
  const deleting = connection?.state === "disconnected" && isRunning(connection);
  const [tone, word] = !connection ? ["plain", "Not connected"] as const : deleting ? ["warn", "Deleting its data"] as const
    : connection.state === "connected" && connection.route === "csv" ? ["good", "Uses your file"] as const : STATE[connection.state];
  return (
    <Section title={tool.title} id={tool.kind} note={tool.description}>
      <div className="tool-state">
        <Tag tone={tone}>{word}</Tag>
        {connection?.late && <Tag tone="warn">Late</Tag>}
        <Updated tool={tool} />
      </div>
      {!connection && <p>{tool.brings}</p>}
      {connection && <State tool={tool} connection={connection} deleting={deleting} act={act} />}
      {isOwner && !deleting && <Actions tool={tool} act={act} refresh={refresh} />}
      <details className="more">
        <summary>What is shared, and who sees it</summary>
        <Access tool={tool} route={connection?.route ?? tool.routes[0]!.route} />
      </details>
    </Section>
  );
}

function Updated({ tool }: { tool: ToolShown }) {
  const { workspace } = useSignedIn();
  const { connection } = tool;
  if (!connection || tool.uploads.length === 0) return null;
  if (!connection.lastOkAt) return connection.state === "connected" && !isRunning(connection) ? <span className="muted">Nothing loaded yet</span> : null;
  return <span className="muted">{connection.route === "csv" ? "Last upload" : "Last updated"} {when(connection.lastOkAt, workspace.timeZone)}</span>;
}

/** What it shares now, what is loading, and anything that went wrong. */
function State({ tool, connection, deleting, act }: { tool: ToolShown; connection: Connection; deleting: boolean; act: ToolProps["act"] }) {
  const { isOwner } = useSignedIn();
  const { sync, problem, state } = connection;
  if (deleting) return <p>Everything that came from {tool.title} is being deleted. This can take a few minutes, and you can leave this page. After that, you can connect it again.</p>;
  return (
    <>
      {connection.choice && (
        <dl className="facts">
          <div><dt>{siteWord(tool, true)}</dt><dd>{connection.choice}</dd></div>
          {connection.brandWords && <div><dt>Your own names</dt><dd>{connection.brandWords.join(", ")}</dd></div>}
        </dl>
      )}
      {problem && <LateNote title={problem.what}>{problem.next}</LateNote>}
      {state === "needs_sign_in" && <p>The sign-in was started but not finished. Nothing is connected yet.</p>}
      {state === "needs_choice" && <p>You're signed in. Pick the {siteWord(tool)}, and loading starts.{connection.route === "csv" && " Until then, your file stays in use."}</p>}
      {state === "needs_file" && <p>No file has been read yet.</p>}
      {state === "disconnected" && !problem && <p>What it brought before is still here. Nothing new comes in.</p>}
      {sync?.status === "running" && <Loading sync={sync} first={connection.lastOkAt === null} />}
      {!problem && state === "connected" && sync?.status === "failed" && <LateNote title="The last update didn't finish.">{sync.missing ?? "Nothing that was here before is lost."}</LateNote>}
      {sync?.status === "partial" && state !== "disconnected" && (
        <LateNote title="Some of the last update is missing.">
          {sync.missing} {sync.rowsSkipped > 0 && `${plural(sync.rowsSkipped, "record was", "records were")} left out.`}{" "}
          {connection.route === "csv" && isOwner && <Button onClick={() => act("rejected")}>See which rows, and why</Button>}
        </LateNote>
      )}
    </>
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

const INSTEAD = { platform: "Sign in instead", direct: "Paste a key instead", csv: "Use a file instead" } as const;

function Actions({ tool, act, refresh }: ToolProps) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [stopping, setStopping] = useState(false);
  const { connection, routes, title } = tool;
  const route = connection?.route ?? routes[0]!.route;
  const begin = (way: typeof route): Start => (way === "platform" ? { step: "explain" } : way === "direct" ? { step: "paste" } : { step: "file" });
  const id = { id: connection?.id ?? "" };
  const state = connection?.state;
  const loading = isRunning(connection);
  const change = `Change ${siteWord(tool)}${tool.choice?.asksBrandWords ? " or names" : ""}`;

  const connect = (label: string) => <Button kind="main" label={`${label}: ${title}`} onClick={() => act(begin(route))}>{label}</Button>;
  const main = !connection ? connect(route === "csv" ? "Upload a file" : "Connect")
    : state === "needs_sign_in" ? <Button kind="main" label={`Finish signing in: ${title}`} onClick={() => act({ step: "sign_in" })}>Finish signing in</Button>
    : state === "needs_choice" ? <Button kind="main" onClick={() => act({ step: "choose" })}>Pick the {siteWord(tool)}</Button>
    : state === "needs_file" ? connect("Upload a file")
    : state === "needs_attention" ? connect(route === "csv" ? "Upload a file" : "Connect again")
    : state === "disconnected" ? (connection.problem ? <Button kind="main" label={`Disconnect again: ${title}`} onClick={() => act("disconnect")}>Disconnect again</Button> : connect(route === "csv" ? "Upload a file" : "Connect again"))
    : route === "csv" ? <Button label={`Upload a newer file: ${title}`} onClick={() => act({ step: "file" })}>Upload a newer file</Button>
    : tool.uploads.length === 0 ? <Button busy={busy} busyLabel="Sending…" onClick={() => void run(async () => { await call("sendTestNote", { params: id }); say(`Sent. Look in ${connection.choice}.`); })}>Send a test note</Button>
    : <Button busy={busy || loading} busyLabel="Updating…" label={`Sync now: ${title}`} onClick={() => void run(async () => { await call("syncNow", { params: id }); await refresh(); })}>Sync now</Button>;

  // Nothing about where the data comes from may change while it is coming in.
  const others = loading ? [] : routes.filter((way) => way.route !== route || state === "needs_choice" && way.route === "csv");
  return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <div className="actions">
        {main}
        {state === "connected" && tool.choice && route === "platform" && !loading && <Button kind="quiet" label={`${change}: ${title}`} onClick={() => act({ step: "choose" })}>{change}</Button>}
        {others.map((way) => <Button key={way.route} kind="quiet" label={`${INSTEAD[way.route]}: ${title}`} onClick={() => act(begin(way.route))}>{INSTEAD[way.route]}</Button>)}
        {(state === "needs_sign_in" || state === "needs_file") && <Button kind="quiet" label={`Stop connecting ${title}`} onClick={() => setStopping(true)}>Stop</Button>}
        {(state === "connected" || state === "needs_attention" || state === "needs_choice") && <Button kind="quiet" label={`Disconnect ${title}`} onClick={() => act("disconnect")}>Disconnect</Button>}
        {state === "disconnected" && tool.uploads.length > 0 && <Button kind="quiet" label={`Delete its data: ${title}`} onClick={() => act("delete")}>Delete its data</Button>}
      </div>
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
function WhoSees({ platform, act }: { platform: Body["platform"]; act: () => void }) {
  const { isOwner } = useSignedIn();
  return (
    <Section title="Who sees your data" id="who" note="Every company between a tool and this page.">
      <dl className="facts">
        <div><dt>Cloudflare</dt><dd>Everything. Groundroot and its database run in your own account there.</dd></div>
        <div><dt>{platform.name}</dt><dd>The sign-ins you make here, and the data of those tools on its way to Groundroot. It sees nothing of tools you connect with a pasted key or a file.</dd></div>
        <div><dt>AI companies</dt><dd>Nothing from here. Connecting a tool doesn't send its data to an AI.</dd></div>
        <div><dt>Groundroot's makers</dt><dd>Nothing.</dd></div>
      </dl>
      {isOwner && platform.saved && <div className="actions"><Button kind="quiet" onClick={act}>Replace the {platform.name} key</Button></div>}
    </Section>
  );
}

