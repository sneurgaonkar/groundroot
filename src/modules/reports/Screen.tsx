// One report, or the main point of all of them. Every report has the same parts
// in the same order, so that whoever knows one can read the others.
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { formatValue } from "../../metrics/format.ts";
import { call } from "../../web/api.ts";
import { Behinds, Detail, List } from "../../web/behind.tsx";
import { days, number, plural, when } from "../../web/format.ts";
import { Button, Empty, ErrorNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Targets, useOpensBrain } from "../../web/targets.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { Against, WeekColumns } from "../numbers/charts.tsx";
import { Standouts } from "../numbers/standouts.tsx";
import { AbPage } from "./Ab.tsx";
import { GroupsPage } from "./Groups.tsx";
import type { Body } from "./output.ts";

type Saved = Omit<Extract<Body, { report: object }>, "page">;
type Report = Saved["report"];
type Opens = Report["numbers"][number]["opens"];
type Table = Report["tables"][number];
type Unit = Table["columns"][number]["unit"];

const TITLES = { website: "Website", paid: "Paid media", email: "Email", search: "Search", content: "Content", assistants: "AI assistants", pipeline: "Pipeline", funnel: "Funnel", signups: "Signups", events: "Product events" } as const;
const ONE_EACH = "One row for each email, with its own rate. Large emails weigh more in the number above.";
/** For numbers that the rows don't simply add up to. */
const ABOUT_ROWS: Record<string, string> = { win_rate: "Every deal won or lost in the 90 days.", paid_cost: "The ad spend. The people it is divided by are behind Leads from ads.", email_click_rate: ONE_EACH, email_reply_rate: ONE_EACH, email_unsubscribe_rate: ONE_EACH, email_arrived_rate: ONE_EACH };
/** Someone else may be making the new copy. After this many looks the button is there for it. */
const LOOKS = 6, LOOK_AGAIN_MS = 10_000;

/** Less than an hour is said in minutes. */
const hours = (value: number): string => { const minutes = Math.round(value * 60); return minutes < 60 ? plural(minutes, "minute") : `${number(Math.round(value * 10) / 10)} ${Math.round(value * 10) === 10 ? "hour" : "hours"}`; };
const write = (value: number | null, unit: Unit, currency: string | null): string =>
  value === null ? "–" : unit === "days" ? `${number(value)} ${value === 1 ? "day" : "days"}` : unit === "hours" ? hours(value) : unit === "place" ? value.toFixed(1)
    : unit === "change" ? `${value > 0 ? "+" : ""}${formatValue(value, "count", null)}` : formatValue(value, unit, currency);
/** Every report covers whole weeks, and is put next to as many days before. */
const lengthOf = ({ from, to }: Report["period"]): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

export default function Screen({ body }: ScreenProps<Body>) {
  if (body.page === "groups") return <GroupsPage first={body} />;
  if (body.page === "ab") return <AbPage emails={body.emails} />;
  if (body.page === "all") return <All reports={body.reports} />;
  return <One key={body.page} first={body} />;
}

function All({ reports }: { reports: Extract<Body, { page: "all" }>["reports"] }) {
  return (
    <ul className="cards wide">
      {reports.map(({ report, main, period }) => (
        <li key={report} className="card">
          <h2><Link to={`/m/reports/${report}`}>{TITLES[report]}</Link></h2>
          <p className="standout">{main}</p>
          <p className="muted">{days(period)}</p>
        </li>
      ))}
    </ul>
  );
}

function One({ first }: { first: Saved }) {
  const [saved, setSaved] = useState(first);
  const [said, setSaid] = useState("");
  const { busy, failure, run } = useAction();
  const { workspace } = useSignedIn();
  const looks = useRef(0), brain = useOpensBrain();
  const { report, builtAt, old } = saved;
  const make = (asked: boolean) => run(async () => {
    const { made, ...next } = await call("refreshReport", { params: { report: report.report } });
    setSaved(next);
    setSaid(!asked ? "" : made ? "This is up to date now." : next.old ? "A new copy is being made already. It shows up here by itself." : "This copy is less than two minutes old, so it stays.");
    if (asked) looks.current = 0;
  });
  // The old copy stays on the page while a new one is made.
  useEffect(() => {
    if (!old || looks.current >= LOOKS) return;
    const timer = setTimeout(() => void make(false), looks.current++ === 0 ? 0 : LOOK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  const [query] = useSearchParams();
  const back = `/m/reports/${report.report}`;
  const opened = { show: query.get("show"), part: query.get("part"), from: query.get("from"), to: query.get("to") };
  if (opened.show && opened.from && opened.to) return <Behind key={JSON.stringify(opened)} report={report} opens={{ show: opened.show, part: opened.part, from: opened.from, to: opened.to }} back={back} />;

  if (report.tables.length === 0 && report.numbers.every((one) => one.value === null)) return <Nothing say={report.main} />;
  const byId = new Map(report.numbers.map((one) => [one.id, address(back, one.opens)]));
  return (
    <>
      <div className="report-head">
        <p className="report-main">{report.main}</p>
        <p className="muted">{days(report.period)}, next to the {lengthOf(report.period)} days before. {report.asOf && `The data is from ${when(report.asOf, workspace.timeZone)}. `}Put together {when(builtAt, workspace.timeZone)}.</p>
        <div className="actions">
          <Button onClick={() => void make(true)} busy={busy} busyLabel="Making a new copy…">Refresh</Button>
          <p className="muted" role="status">{busy || !old ? said : "Something new came in since. A newer copy is on its way."}</p>
        </div>
        {failure && <ErrorNote failure={failure} retry={() => void make(true)} busy={busy} />}
      </div>
      <ul className="cards report-numbers">{report.numbers.map((one) => <li key={one.id}><Headline one={one} before={`the ${lengthOf(report.period)} days before`} to={address(back, one.opens)} /></li>)}</ul>
      {report.targets.length > 0 && <Section title="Targets" note={`Up to now, and not only for the days of this report.${report.report === "funnel" ? " Counted as in Numbers: contacts and deals, where the steps below count companies." : ""}`}><Targets of={report.targets} brain={brain} /></Section>}
      {report.trend && (
        <Section title="Week by week" note={report.trend.note}>
          <WeekColumns card={{ definition: report.trend, currency: report.trend.currency, trend: report.trend.points, comparison: report.trend }} />
        </Section>
      )}
      <Standouts of={report.standouts} to={(id) => byId.get(id) ?? null} />
      {report.tables.map((table) => <Section key={table.id} title={table.title} note={table.note ?? undefined}>{table.rows.length > 0 && <Parts table={table} currency={report.currency} back={back} />}</Section>)}
      <Section title="What the numbers mean">
        <p>Select a number to see what it means and the rows behind it.</p>
        <List notes={report.notes} />
      </Section>
    </>
  );
}

function Nothing({ say }: { say: string }) {
  const { isOwner, modules } = useSignedIn();
  const connect = isOwner && modules.some((module) => module.name === "connections" && module.enabled);
  return <Empty icon="reports" title="Nothing to report yet" action={connect && <Link className="button main" to="/m/connections">Connect a tool</Link>}>{say}{!isOwner && " An owner can do that."}</Empty>;
}

const address = (back: string, { show, part, from, to }: Opens): string => `${back}?${new URLSearchParams({ show, ...(part !== null && { part }), from, to })}`;

function Headline({ one, before, to }: { one: Report["numbers"][number]; before: string; to: string }) {
  const unusual = one.state === "above" || one.state === "below";
  return (
    <article className={unusual ? "card unusual" : "card"}>
      <h2 className="card-title">{one.value === null ? one.title : <Link to={to}>{one.title}</Link>}</h2>
      {one.value === null ? <p className="card-none">Not known</p> : <p className="card-value">{write(one.value, one.unit, one.currency)}</p>}
      <Against state={one.value === null ? "unknown" : one.state}>{one.value === null ? one.notes[0] ?? one.say : one.say}</Against>
      <p className="muted">{one.before === null ? `Not known for ${before}.` : `${write(one.before, one.unit, one.currency)} in ${before}.`}</p>
      {(one.sample || one.late || (!one.complete && one.value !== null)) && <p className="actions">{one.sample && <Tag>Sample</Tag>}{one.late && <Tag tone="warn">Late</Tag>}{!one.complete && one.value !== null && <Tag>Not complete</Tag>}</p>}
    </article>
  );
}

function Parts({ table: { title, rowTitle, columns, rows, bars }, currency, back }: { table: Table; currency: string; back: string }) {
  const top = Math.max(...rows.map((row) => row.values[0] ?? 0), 0) || 1;
  return (
    <div className="scroll" tabIndex={0} role="group" aria-label={title}>
      <table className={bars ? "table report-table drawn" : "table report-table"}>
        <thead><tr><th scope="col">{rowTitle}</th>{bars && <th scope="col"><span className="hidden">Drawn to scale</span></th>}{columns.map((one) => <th key={one.title} scope="col" className="num">{one.title}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.label} ${row.note ?? ""} ${row.link ?? ""}`} className={row.total ? "sum" : undefined}>
              <th scope="row">{row.link ? <a href={row.link} target="_blank" rel="noreferrer">{row.label}<span className="hidden"> (opens in a new tab)</span></a> : row.label}{row.note && <span className="muted under">{row.note}</span>}</th>
              {bars && <td><svg className="bar" aria-hidden="true"><rect className="whole" x="0" y="8" height="8" rx="1" width={`${((row.values[0] ?? 0) / top) * 100}%`} /></svg></td>}
              {row.values.map((value, i) => {
                const { unit, title: column } = columns[i]!, opens = row.opens[i];
                const text = write(value, unit, currency);
                return <td key={column} className="num">{opens ? <Link to={address(back, opens)} aria-label={`${text}, ${row.label}, ${column}`}>{text}</Link> : text}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const same = (a: Opens | null | undefined, b: Opens): boolean => !!a && a.show === b.show && a.part === b.part && a.from === b.from && a.to === b.to;
/** What the page said this number was, and which part it is. */
function lookUp({ numbers, tables, currency }: Report, opens: Opens): { value: string; part: string | null } | null {
  for (const table of tables) for (const row of table.rows) for (const [i, one] of row.opens.entries()) if (same(one, opens)) return { value: write(row.values[i]!, table.columns[i]!.unit, currency), part: row.label };
  const number = numbers.find((one) => same(one.opens, opens));
  return number ? { value: write(number.value, number.unit, number.currency), part: null } : null;
}

function Behind({ report, opens, back }: { report: Report; opens: Opens; back: string }) {
  const { show, part, from, to } = opens;
  const { modules, person } = useSignedIn();
  const ask = { params: { show }, query: { from, to, ...(part !== null && { part }) } };
  const first = useLoad("reportRows", ask);
  const brain = modules.some((module) => module.name === "brain" && module.enabled && module.roles.includes(person.role));
  const found = lookUp(report, opens);
  const about = first.data?.number;
  return (
    <Detail title={about?.title ?? "Rows behind this number"} back={back} to={`the ${report.report === "assistants" ? TITLES.assistants : TITLES[report.report].toLowerCase()} report`}>
      <div>
        {found && <p className="card-value">{found.value}</p>}
        <p className="muted">{found?.part && `${found.part}. `}{days({ from, to })}</p>
      </div>
      {first.failure && !first.data ? <ErrorNote failure={first.failure} retry={() => void first.reload()} busy={first.busy} /> : (
        <>
          {about && (
            <Section title="What it means">
              <p>{about.text}</p>
              <p className="muted">
                Version {about.version}. {about.factKey ? "These words come from an approved fact." : "This is Groundroot's own wording."}{" "}
                {brain && about.factKey && <Link to={`/m/brain?fact=${encodeURIComponent(about.factKey)}`}>See the fact in Brain</Link>}
              </p>
            </Section>
          )}
          <Section title="Rows behind it" note={ABOUT_ROWS[about?.id ?? ""]}>
            {first.data ? <Behinds unit={first.data.number.unit} first={first} more={(after) => call("reportRows", { ...ask, query: { ...ask.query, after } })} /> : <p role="status" className="muted">Loading the rows…</p>}
          </Section>
        </>
      )}
    </Detail>
  );
}
