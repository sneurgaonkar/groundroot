import { useEffect, useState } from "react";
import { Link } from "react-router";
import { inChat } from "../../automations/words.ts";
import { chatNames } from "../../core/chat.ts";
import type { Returns } from "../../core/contract.ts";
import { call } from "../api.ts";
import { when } from "../format.ts";
import type { IconName } from "../icons.tsx";
import { Button, Empty, ErrorNote, Load, PageHead, Rows, Section, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

type Data = Returns<"runs">;
type Run = Data["runs"][number];
const SIGN: Record<Run["kind"], IconName> = { sync: "connections", automation: "steps", morning: "chat", page: "page" };
const STATE: Record<Run["state"], [string, "good" | "warn" | "bad" | "plain"]> = { running: ["Running", "plain"], ok: ["Done", "good"], partial: ["Partly done", "warn"], failed: ["Failed", "bad"], waits: ["In the next morning message", "plain"] };
const WHERE: Record<Run["kind"], [string, string] | null> = { sync: ["/m/connections", "Open Connections"], automation: ["/m/automations", "Open Automations"], morning: ["/settings#morning", "Open Settings"], page: null };

export default function RunsPage() {
  const [only, setOnly] = useState(false);
  return (
    <div className="logs">
      <PageHead title="Runs" lead="What Groundroot did by itself: what ran, how it went, and why something didn't.">
        <div className="row-aside">
          <button type="button" role="switch" className="switch" aria-checked={only} aria-labelledby="only-problems" onClick={() => setOnly(!only)}><span className="knob" aria-hidden="true" />{only ? "On" : "Off"}</button>
          <span id="only-problems">Show only what went wrong</span>
        </div>
      </PageHead>
      <List key={String(only)} only={only} />
    </div>
  );
}

function List({ only }: { only: boolean }) {
  const { workspace } = useSignedIn();
  const load = useLoad("runs", { query: only ? { only: "problems" } : {} });
  return (
    <Load from={load} name="the runs" rows={8}>
      {(data) => (
        <>
          {data.late && (
            <p className="note warn" role="status">
              {data.late.since ? `No scheduled work has finished since ${when(data.late.since, workspace.timeZone)}.` : "No scheduled work has run yet."} It should run every night. In Cloudflare, check that this Worker still has its Cron Trigger. <Link to="/health">Open Health</Link>
            </p>
          )}
          <Section title="Each run"><Runs key={data.runs[0]?.id ?? ""} first={data} only={only} /></Section>
          <Section title="Nightly work" note="Work that has no page of its own. This is how it went last time.">
            <Rows
              empty={only ? "All of it went well last time." : "Nothing has run by itself yet. The first night does."}
              items={data.nightly.filter((job) => !only || job.problem).map((job) => ({
                id: job.id, icon: "/runs" as const, title: job.title, detail: <>{job.does}{job.problem && <> <strong>{job.problem.what}</strong> {job.problem.next}</>}</>,
                aside: <><span className="muted">{job.lastOkAt ? `Last finished ${when(job.lastOkAt, workspace.timeZone)}` : "Hasn't finished yet"}</span>{job.problem && <Tag tone="bad">Failed</Tag>}</>,
              }))}
            />
          </Section>
        </>
      )}
    </Load>
  );
}

function Runs({ first, only }: { first: Data; only: boolean }) {
  const { workspace } = useSignedIn();
  const [pages, setPages] = useState([first]);
  const { busy, failure, run } = useAction();
  useEffect(() => setPages([first]), [first]);
  const before = pages.at(-1)!.before;
  const runs = pages.flatMap((page) => page.runs);
  if (runs.length === 0) return <Empty icon="/runs" title={only ? "Nothing went wrong" : "Nothing has run yet"}>{only ? "Runs that fail or stop partway show up here." : "Runs show up here once a tool is connected, or after the first night."}</Empty>;
  return (
    <>
      <Rows
        empty=""
        items={runs.map((one) => {
          const [word, tone] = STATE[one.state];
          const where = one.problem ? WHERE[one.kind] : null;
          return {
            id: one.id, icon: SIGN[one.kind], title: one.kind === "automation" ? inChat(one.title, chatNames(workspace.chat)) : one.title,
            detail: <>{one.does}{one.counts && ` ${one.counts}.`}{one.problem && <> <strong>{one.problem}</strong></>}{where && <> <Link to={where[0]}>{where[1]}</Link></>}</>,
            aside: <><span className="muted">{when(one.startedAt, workspace.timeZone)}{one.finishedAt && `, ${took(one)}`}</span><Tag tone={tone}>{word}</Tag></>,
          };
        })}
      />
      {failure && <ErrorNote failure={failure} />}
      {before
        ? <div className="actions older"><Button busy={busy} busyLabel="Loading…" onClick={() => void run(async () => {
            const page = await call("runs", { query: { before, ...(only && { only: "problems" as const }) } });
            setPages((old) => [...old, page]);
          })}>Show older</Button></div>
        : <p className="muted older">That's everything.</p>}
    </>
  );
}

function took({ startedAt, finishedAt }: Run): string {
  const seconds = Math.max(1, Math.round((Date.parse(finishedAt!) - Date.parse(startedAt)) / 1000));
  return seconds < 60 ? `took ${seconds} sec` : `took ${Math.round(seconds / 60)} min`;
}
