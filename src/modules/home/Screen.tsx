import { Link } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { day, dayOf, number, when, words } from "../../web/format.ts";
import { Empty, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import type { Body } from "./output.ts";

const STORED = { companies: "Companies", leads: "Leads", deals: "Deals", calls: "Calls", meetings: "Meetings", campaigns: "Campaigns" };
const RUN = { running: ["plain", "Running"], ok: ["good", "Finished"], partial: ["warn", "Finished in part"], failed: ["bad", "Failed"] } as const;
const SOURCE = { connected: ["good", "Connected"], needs_attention: ["warn", "Needs attention"], disconnected: ["plain", "Disconnected"] } as const;

export default function Screen({ body }: ScreenProps<Body>) {
  const { workspace, isOwner } = useSignedIn();
  const { timeZone } = workspace;
  if (body.sources.length === 0 && body.stored.length === 0 && body.changes.length === 0 && body.openDecisions.total === 0) {
    return (
      <Empty title="Nothing here yet" action={isOwner && <div className="actions"><Link className="button main" to="/settings#sample">Load the sample company</Link><Link className="button plain" to="/m/connections">Connect your tools</Link></div>}>
        This page shows what changed, what needs an answer and what's running, once there is something to show.{" "}
        {isOwner ? "A made-up company is the quickest way to look around." : "Ask an owner to load the sample company or to connect a tool."}
      </Empty>
    );
  }
  return (
    <>
      {body.stored.length > 0 && (
        <dl className="figures" aria-label="What is stored">
          {body.stored.map((item) => <div key={item.kind}><dt>{STORED[item.kind]}</dt><dd>{number(item.rows)}</dd></div>)}
        </dl>
      )}
      <Section title="Needs an answer" note={body.openDecisions.total > body.openDecisions.newest.length && `The newest ${body.openDecisions.newest.length} of ${number(body.openDecisions.total)}.`}>
        <Rows
          empty="No open questions."
          items={body.openDecisions.newest.map((item) => ({ id: item.id, title: item.question, aside: `Asked ${dayOf(item.askedAt, timeZone)}` }))}
        />
      </Section>
      <Section title="What changed">
        <Rows
          empty="No changes noted yet."
          items={body.changes.map((item) => ({ id: item.id, title: item.title, detail: [...new Set([item.kind, item.channel])].filter((part) => part !== null).map(words).join(", "), aside: day(item.happenedOn) }))}
        />
      </Section>
      <Section title="What's running">
        <Rows
          empty="Nothing has run yet."
          items={body.runs.map((item) => ({ id: item.id, title: words(item.module), detail: item.errorPlain, aside: <><Tag tone={RUN[item.status][0]}>{RUN[item.status][1]}</Tag>{when(item.started, timeZone)}</> }))}
        />
      </Section>
      <Section title="Where data comes from">
        <Rows
          empty="No tool is connected yet."
          items={body.sources.map((item) => ({
            id: item.id,
            title: item.label,
            detail: item.route === "sample" ? "Made-up data" : item.route === "csv" ? "Uploaded file" : null,
            aside: <><Tag tone={SOURCE[item.status][0]}>{SOURCE[item.status][1]}</Tag>{item.lastOkAt ? `Last updated ${when(item.lastOkAt, timeZone)}` : "Not loaded yet"}</>,
          }))}
        />
      </Section>
    </>
  );
}
