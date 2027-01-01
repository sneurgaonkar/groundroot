import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { REGIONS } from "../../core/regions.ts";
import { bytes, day, dollars, number, plural, when, words } from "../format.ts";
import { Icon } from "../icons.tsx";
import { Load, PageHead, Rows, Section, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useLoad } from "../use.ts";

const STORED = { companies: "Companies", leads: "Leads", deals: "Deals", calls: "Calls", meetings: "Meetings", campaigns: "Campaigns" };

export default function HealthPage() {
  const health = useLoad("health");
  const alerts = useLoad("alerts");
  const { workspace } = useSignedIn();
  const problems = (
    <Section title="Problems">
      <Load from={alerts} name="problems" rows={1}>
        {(data) => data.alerts.length === 0 ? <p className="all-well"><Icon name="good" />No open problems.</p> : (
          <Rows
            empty=""
            items={data.alerts.map((alert) => ({ id: alert.id, icon: "bad" as const, title: alert.what, detail: alert.next, aside: `Since ${when(alert.openedAt, workspace.timeZone)}` }))}
          />
        )}
      </Load>
    </Section>
  );
  return (
    <div className="logs">
      <PageHead title="Health" lead="Whether everything runs, and what to do if it doesn't." />
      {health.data === null && problems}
      <Load from={health} name="health" rows={6}>{(data) => <><Overall health={data} />{problems}<Details health={data} timeZone={workspace.timeZone} /></>}</Load>
    </div>
  );
}

/** The answer first: does it work, and how much room is left. */
function Overall({ health }: { health: Returns<"health"> }) {
  const used = health.databaseBytes;
  return (
    <Section title="Overall">
      <dl className="overall">
        <div className={health.ok ? "works" : "broken"}><dt>Status</dt><dd><Icon name={health.ok ? "good" : "bad"} size={20} />{health.ok ? "Working" : "Not working fully"}</dd></div>
        <div>
          <dt>Database</dt>
          <dd>{used === null ? "Size not known right now" : <>{bytes(used)} of {bytes(health.databaseLimitBytes)} used <meter aria-label="Database space used" min={0} max={health.databaseLimitBytes} high={health.databaseLimitBytes * 0.7} value={used} /></>}</dd>
        </div>
        <div><dt>AI spending this month</dt><dd>{dollars(health.aiSpendUsd)}</dd></div>
        <div><dt>Version</dt><dd>{health.version}</dd></div>
      </dl>
    </Section>
  );
}

/** From here on, people notice it: a page asks the database a few times in a row. */
const SLOW_MS = 60;

/** Only what Cloudflare told the app just now. */
function Place({ place: { region, answerMs, isFarFromYou } }: { place: Returns<"health">["place"] }) {
  return (
    <Section title="Where your data is" note="A region is about speed. It's no promise that data stays in a country.">
      <div className="stack">
        <p>{region ? <>Your main database is in this region: <strong>{REGIONS[region]}</strong>.</> : "Cloudflare doesn't say right now where your database is."} The app waited {answerMs < 1 ? "less than 1" : number(answerMs)} ms for its last answer.</p>
        {answerMs >= SLOW_MS && <p>That's long, so pages open slowly. The app may be running far from the database. If it stays like this, run the last deploy again: it puts the app beside the database.</p>}
        {isFarFromYou && <p>You seem to be far from there, so pages may open more slowly for you than for people nearby.</p>}
      </div>
    </Section>
  );
}

function Details({ health, timeZone }: { health: Returns<"health">; timeZone: string }) {
  return (
    <>
      <div className="halves">
        <Section title="Tools" note="A tool is late when its last good update is more than 26 hours old, or when its updates bring no new days for longer than usual.">
          <Rows
            empty="No tool is connected yet."
            items={health.sources.map((source) => ({
              id: source.id,
              title: source.label,
              detail: <>{source.lastOkAt ? `Last updated ${when(source.lastOkAt, timeZone)}` : "Not loaded yet"}{source.newestDay && `. Newest day: ${day(source.newestDay)}`}{(source.late || source.status === "needs_attention") && <>. <Link to="/m/connections">Fix it in Connections</Link></>}</>,
              aside: <>{source.late && <Tag tone="warn">Late</Tag>}<Tag tone={source.status === "connected" ? "good" : source.status === "needs_attention" ? "bad" : "plain"}>{words(source.status)}</Tag></>,
            }))}
          />
        </Section>
        <Section title="Scheduled work">
          <Rows
            empty="Nothing has run by itself yet."
            items={health.jobs.map((job) => ({
              id: job.name,
              title: words(job.name),
              detail: job.lastOkAt ? `Last finished ${when(job.lastOkAt, timeZone)}` : "Hasn't finished yet",
              aside: job.failuresInARow > 0 && <><Tag tone="bad">Failed {plural(job.failuresInARow, "time")} in a row</Tag>{job.lastErrorCode && <code>{job.lastErrorCode}</code>}</>,
            }))}
          />
        </Section>
      </div>
      <Place place={health.place} />
      {health.stored.length > 0 && (
        <Section title="What is stored" note="How many rows the database holds. Numbers shows what they mean.">
          <dl className="figures">
            {health.stored.map((item) => <div key={item.kind}><dt>{STORED[item.kind]}</dt><dd>{number(item.rows)}</dd></div>)}
          </dl>
        </Section>
      )}
      <Section title="Errors" note="Codes only. Groundroot never records what people typed or saw.">
        {health.errors.length === 0 ? <p className="muted">No errors recorded.</p> : (
          // Focusable, so that a keyboard can scroll it on a narrow screen.
          <div className="scroll" role="region" aria-label="Table of errors" tabIndex={0}>
            <table className="table">
              <thead><tr><th scope="col">Code</th><th scope="col">Where</th><th scope="col">Version</th><th scope="col" className="num">Times</th><th scope="col">Last seen</th></tr></thead>
              <tbody>
                {health.errors.map((error) => (
                  <tr key={`${error.code} ${error.route} ${error.version}`}><td><code>{error.code}</code></td><td><code>{error.route}</code></td><td>{error.version}</td><td className="num">{number(error.times)}</td><td>{when(error.lastSeen, timeZone)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
