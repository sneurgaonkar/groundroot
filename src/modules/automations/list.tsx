import { useState } from "react";
import { Link } from "react-router";
import { SKILL_FILE, toSkill } from "../../automations/skill.ts";
import type { AutomationRow } from "../../automations/shapes.ts";
import { NO_CHAT } from "../../core/chat.ts";
import { call, saveText } from "../../web/api.ts";
import { plural, when as moment } from "../../web/format.ts";
import { Button, Confirm, Dialog, ErrorNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { usePage } from "./shared.tsx";
import { TryDialog } from "./try.tsx";

export function Switch({ on, busy, labelledBy, onClick }: { on: boolean; busy: boolean; labelledBy: string; onClick: () => void }) {
  return <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby={labelledBy} aria-disabled={busy || undefined} onClick={onClick}><span className="knob" aria-hidden="true" />{busy ? "Saving…" : on ? "On" : "Off"}</button>;
}

export function List({ onBuild }: { onBuild: (what: string) => void }) {
  const { body: { automations } } = usePage();
  return <Section title="Yours" note="They never change anything in your CRM, and never set off each other."><ul className="rows">{automations.map((row) => <One key={row.id} row={row} onBuild={onBuild} />)}</ul></Section>;
}

const STATE: Record<AutomationRow["runs"][number]["state"], [words: string, tone: "plain" | "good" | "bad"]> = {
  working: ["Working", "plain"], done: ["Done", "good"], morning: ["In the next morning message", "plain"], waiting: ["Note goes out in working hours", "plain"], dropped: ["No longer wanted", "plain"], failed: ["Not done", "bad"],
};
const isShared = (row: AutomationRow) => row.rule?.steps.some((step) => step.do === "note" && ["chat", "slack", "teams"].includes(step.to.to)) ?? false;

function One({ row, onBuild }: { row: AutomationRow; onBuild: (what: string) => void }) {
  const { body: { slack, currency }, done } = usePage();
  const { workspace } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [open, setOpen] = useState<"remove" | "try" | "versions" | "file" | null>(null);
  const { id, on, rule, runs, by, title, sentence, later } = row;
  const [last] = runs;
  return (
    <li>
      <div className="row-main automation">
        <span className="row-title" id={`automation-${id}`}>{title}</span>
        {sentence !== title && <span>{sentence}</span>}
        {rule === null && <span className="muted">Another version of Groundroot made this one. It doesn't run in this version.</span>}
        {on && isShared(row) && !slack && <span className="muted">{NO_CHAT}, so no note can be sent there. <Link to="/m/connections#slack">Open Connections</Link></span>}
        <span className="muted">{by && `Added by ${by}. `}{last ? `Last time: ${moment(last.at, workspace.timeZone)}.` : on ? "Nothing has set it off yet." : ""}{later > 0 && ` ${plural(later, "second step waits", "second steps wait")} for ${later === 1 ? "its" : "their"} day.`}</span>
        {last?.problem && <span className="tool-state"><Tag tone="bad">Didn't work</Tag><span className="muted">{last.problem.what} {last.problem.next}</span></span>}
        {failure && <ErrorNote failure={failure} />}
        {rule && <span className="actions">
          <Button kind="quiet" label={`Change: ${title}`} onClick={() => onBuild(id)}>Change</Button>
          <Button kind="quiet" label={`Test it: ${title}`} onClick={() => setOpen("try")}>Test it</Button>
        </span>}
        {runs.length > 0 && (
          <details className="more">
            <summary>What it did ({row.total})</summary>
            <ul className="rows">
              {runs.map((one) => (
                <li key={one.id}>
                  <div className="row-main"><span>{moment(one.at, workspace.timeZone)}</span>{one.problem && <span className="muted">{one.problem.what}</span>}</div>
                  <div className="row-aside"><Tag tone={STATE[one.state][1]}>{STATE[one.state][0]}</Tag></div>
                </li>
              ))}
            </ul>
            {row.total > runs.length && <p className="muted">These are the last {runs.length}. It keeps 90 days.</p>}
          </details>
        )}
        <details className="more">
          <summary>More<span className="hidden"> for {title}</span></summary>
          <span className="actions">
            {rule && !row.old && <Button kind="quiet" label={`Earlier versions: ${title}`} onClick={() => setOpen("versions")}>Earlier versions</Button>}
            {rule && <Button kind="quiet" label={`Download: ${title}`} onClick={() => setOpen("file")}>Download</Button>}
            <Button kind="quiet" label={`Remove: ${title}`} onClick={() => setOpen("remove")}>Remove</Button>
          </span>
        </details>
      </div>
      <div className="row-aside">
        {(rule || on) && <Switch on={on} busy={busy} labelledBy={`automation-${id}`} onClick={() => void run(async () => {
          await call("switchAutomation", { params: { id }, body: { on: !on } });
          await done(on ? "The automation is off. What still waited isn't sent." : "The automation is on. It acts on what happens from now on.");
        })} />}
      </div>
      {open === "remove" && (
        <Confirm title="Remove this automation?" yes="Remove" busyLabel="Removing…" onClose={() => setOpen(null)} onYes={async () => { await call("removeAutomation", { params: { id } }); await done("The automation is removed."); }}>
          <p>{sentence}</p>
          <p>Its history and its earlier versions go too. What it already posted, asked or wrote down stays.</p>
        </Confirm>
      )}
      {open === "try" && rule && <TryDialog rule={rule} onClose={() => setOpen(null)} />}
      {open === "versions" && <Versions row={row} onClose={() => setOpen(null)} />}
      {open === "file" && rule && (
        <Confirm title="Download as a file" yes="Download" busyLabel="Saving…" onClose={() => setOpen(null)} onYes={async () => saveText(SKILL_FILE, toSkill(rule, currency))}>
          <p>It holds the whole automation as text, for another Groundroot or to keep. Channels, people, and the names of your stages, owners and sources aren't in it.</p>
          <p>Its name and your own wording of the notes are. Read them before you share it.</p>
        </Confirm>
      )}
    </li>
  );
}

function Versions({ row: { id, title }, onClose }: { row: AutomationRow; onClose: () => void }) {
  const list = useLoad("automationVersions", { params: { id } });
  const { done } = usePage();
  const { workspace } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <Dialog title={`Earlier versions of ${title}`} onClose={onClose}>
      <div className="stack">
        {failure && <ErrorNote failure={failure} />}
        <Load from={list} name="the versions" rows={3}>{({ versions }) => (
          <ul className="rows">{versions.map(({ version, at, by, sentence }, i) => (
            <li key={version}>
              <div className="row-main"><span className="muted">{moment(at, workspace.timeZone)}{by && `, by ${by}`}</span><span>{sentence}</span></div>
              <div className="row-aside">{i === 0 ? <Tag>Now</Tag> : <Button busy={busy} busyLabel="Working…" label={`Bring back version ${version}`} onClick={() => void run(async () => {
                await call("restoreAutomation", { params: { id, version: String(version) } });
                onClose();
                await done("The earlier version is back.");
              })}>Bring back</Button>}</div>
            </li>
          ))}</ul>
        )}</Load>
        <div className="actions"><Button onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}
