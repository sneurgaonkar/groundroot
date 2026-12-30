// The numbers of one period, and behind each one its weeks, parts and rows.
// What is open is in the address, so any view can be shared or bookmarked.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { bridgePart, metricId, presetName } from "../../core/contract.ts";
import type { ScreenProps } from "../../core/module.ts";
import { formatValue } from "../../metrics/format.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { day, days, number, plural, when } from "../../web/format.ts";
import { Button, Empty, ErrorNote, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { BridgeTable, NumberCard, shown, WeekColumns } from "./charts.tsx";
import type { Body } from "./output.ts";
import { Standouts } from "./standouts.tsx";

type Card = Body["cards"][number];
type Id = Card["definition"]["id"];

const GROUPS: { title: string; ids: Id[] }[] = [
  { title: "Leads", ids: ["leads", "qualified_leads", "cost_per_qualified_lead", "ad_spend"] },
  { title: "Deals", ids: ["open_pipeline", "deals_created", "deals_created_value", "won_revenue", "win_rate"] },
  { title: "Website and search", ids: ["sessions", "key_events", "brand_clicks", "non_brand_clicks"] },
];
const PERIODS = [["this_week", "This week"], ["last_week", "Last week"], ["last_4_weeks", "Last 4 weeks"], ["quarter_to_date", "Quarter to date"]] as const;
const PARTS = { new: "New value", raised: "Raised", lowered: "Lowered", won: "Won", lost: "Lost", pushed: "Moved to a later month" } as const;

/** The address without what is open, and with `more`. */
function useAddress() {
  const [query] = useSearchParams();
  return (more: Record<string, string> = {}) => {
    const next = new URLSearchParams();
    for (const key of ["period", "from", "to"]) if (query.has(key)) next.set(key, query.get(key)!);
    for (const [key, value] of Object.entries(more)) next.set(key, value);
    const text = next.toString();
    return `/m/numbers${text ? `?${text}` : ""}`;
  };
}

export default function Screen({ body }: ScreenProps<Body>) {
  const [query] = useSearchParams();
  const [from, to] = [query.get("from"), query.get("to")];
  const period = presetName.safeParse(query.get("period") ?? "last_week").data ?? "last_week";
  const custom = from !== null && to !== null;
  const here = custom ? body.preset === null && body.period.from === from && body.period.to === to : body.preset === period;
  return (
    <>
      <PeriodPicker current={custom || query.has("custom") ? "custom" : period} from={from ?? body.period.from} to={to ?? body.period.to} />
      {here ? <View board={body} /> : <Other key="other" asked={custom ? { from, to } : { period }} />}
    </>
  );
}

/** Keeps the last numbers on screen, dimmed, while the next ones load. */
function Other({ asked }: { asked: { period: (typeof PERIODS)[number][0] } | { from: string; to: string } }) {
  const board = useLoad("numbers", { query: asked });
  if (board.failure && !board.busy) return <ErrorNote failure={board.failure} retry={() => void board.reload()} />;
  return <div className={board.busy && board.data ? "refreshing" : undefined} aria-busy={board.busy}><Load from={board} name="the numbers">{(data) => <View board={data} />}</Load></div>;
}

function PeriodPicker({ current, from, to }: { current: string; from: string; to: string }) {
  const [query] = useSearchParams();
  const navigate = useNavigate();
  // The open number stays open when the days change.
  const keep = (more: Record<string, string>) => {
    const next = new URLSearchParams(more);
    for (const key of ["metric", "bridge"]) if (query.has(key)) next.set(key, query.get(key)!);
    return `/m/numbers?${next}`;
  };
  return (
    <div className="periods">
      <nav aria-label="Period">
        <ul>
          {PERIODS.map(([value, label]) => <li key={value}><Link to={keep({ period: value })} aria-current={current === value ? "true" : undefined}>{label}</Link></li>)}
          <li><Link to={keep({ period: query.get("period") ?? "last_week", custom: "yes" })} aria-current={current === "custom" ? "true" : undefined}>Other days</Link></li>
        </ul>
      </nav>
      {current === "custom" && (
        <Form
          key={`${from}|${to}`}
          submit="Show these days"
          busyLabel="Loading…"
          onSubmit={async (read) => {
            const picked = { from: read("from"), to: read("to") };
            if (picked.from > picked.to) throw new ApiFailure("bad_input", "The first day is after the last one.", "Change one of the two days.", undefined, { from: "Pick a day that isn't after the last one." });
            // The server checks the rest, such as days in the future, before the page moves.
            await call("numbers", { query: picked });
            void navigate(keep(picked));
          }}
        >
          <div className="two">
            <Field name="from" type="date" label="First day" defaultValue={from} />
            <Field name="to" type="date" label="Last day" defaultValue={to} />
          </div>
        </Form>
      )}
    </div>
  );
}

function View({ board }: { board: Omit<Body, "preset"> }) {
  const [query] = useSearchParams();
  const { isOwner, sampleLoaded, modules } = useSignedIn();
  const address = useAddress();
  const metric = metricId.safeParse(query.get("metric")).data;
  const part = bridgePart.safeParse(query.get("bridge")).data;
  const card = board.cards.find((one) => one.definition.id === metric);
  if (card) return <Behind card={card} back={address()} />;
  if (part && board.bridge) return <BehindBridge part={part} bridge={board.bridge} back={address()} />;

  if (board.cards.every((one) => one.asOf === null && one.value === null)) {
    const connections = modules.find((module) => module.name === "connections" && module.enabled);
    return (
      <Empty title="No numbers yet" action={isOwner && <div className="actions">{connections && <Link className="button main" to="/m/connections">Connect a tool</Link>}{!sampleLoaded && <Link className={`button ${connections ? "" : "main"}`} to="/settings#sample">Look at it with sample data</Link>}</div>}>
        This page counts leads, pipeline, visits and spend once a tool brings them. {isOwner ? "Connect your CRM first: most of the numbers come from it." : "Ask an owner to connect your CRM."}
      </Empty>
    );
  }
  return (
    <>
      <h2 className="period-title">{days(board.period)}</h2>
      <Standouts of={board.standouts} to={(id) => address({ metric: id })} />
      {GROUPS.map(({ title, ids }) => {
        const cards = ids.map((id) => board.cards.find((one) => one.definition.id === id)!);
        return (
          <Section key={title} title={title}>
            <ul className="cards">{cards.map((one) => <li key={one.definition.id}><NumberCard card={one} to={address({ metric: one.definition.id })} /></li>)}</ul>
            <Notes cards={cards} />
          </Section>
        );
      })}
      {board.bridge && (
        <Section id="bridge" title="Pipeline bridge" note="How the value of open deals changed between the start and the end of these days.">
          <BridgeTable bridge={board.bridge} link={(name) => address({ bridge: name })} />
          <p>
            {board.bridge.pushedDeals === 0 ? "No open deal moved its close date to a later month." : (
              <>Separately, <Link to={address({ bridge: "pushed" })}>{plural(board.bridge.pushedDeals, "open deal")} worth {formatValue(board.bridge.pushedValue, "money", board.bridge.currency)}</Link> moved to a later month. That changes when money may come, not how much is open.</>
            )}
          </p>
          <List notes={board.bridge.notes} />
        </Section>
      )}
    </>
  );
}

/** What several numbers have to say is said once. */
function Notes({ cards }: { cards: Card[] }) {
  const said = new Map<string, string[]>();
  for (const card of cards) if (card.value !== null) for (const note of card.notes) said.set(note, [...(said.get(note) ?? []), card.definition.title]);
  const known = cards.filter((card) => card.value !== null).length;
  return <List notes={[...said].map(([note, titles]) => (titles.length === known && known > 1 ? note : `${titles.join(", ")}: ${note}`))} />;
}
function List({ notes }: { notes: string[] }) {
  return notes.length === 0 ? null : <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>;
}

/** Takes focus when it opens, so a keyboard or screen reader lands on what was asked for. */
function Detail({ title, back, children }: { title: string; back: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); window.scrollTo(0, 0); }, [title]);
  return (
    <div className="stack detail">
      <p><Link to={back}>Back to all numbers</Link></p>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      {children}
    </div>
  );
}

function Behind({ card, back }: { card: Card; back: string }) {
  const { definition, period, comparison, value, parts, notes, asOf, late, complete } = card;
  const { workspace, modules, person } = useSignedIn();
  const [part, setPart] = useState<string | null>(null);
  const brain = modules.some((module) => module.name === "brain" && module.enabled && module.roles.includes(person.role));
  // An unusual number shows each part next to its usual level, also a part that has nothing now.
  const split = card.against.length > 0 ? card.against : parts.map((one) => ({ ...one, usual: null, difference: null }));
  const compared = card.against.length > 0;
  const top = Math.max(...split.map((one) => one.value), 1);
  const way = (difference: number) => (difference === 0 ? "None" : `${difference > 0 ? "+" : "−"}${shown(card, Math.abs(difference))}`);
  return (
    <Detail title={definition.title} back={back}>
      <div>
        <p className="card-value">{shown(card, value)}</p>
        <p className="muted">{days(period)}. {comparison.say}</p>
        <p className="muted">{asOf ? `As of ${when(asOf, workspace.timeZone)}.` : "Nothing has been loaded yet."}</p>
        <p className="actions">{card.sample && <Tag>Sample</Tag>}{late && <Tag tone="warn">Late</Tag>}{!complete && <Tag>Not complete</Tag>}</p>
      </div>
      {late && <LateNote title="Late: this is older than it should be.">The tool behind it hasn't sent its newest data. The number can still change.</LateNote>}
      <List notes={notes} />
      <Section title="Week by week"><WeekColumns card={card} /></Section>
      {split.length > 0 && (
        <Section title={definition.splitBy === "campaign" ? "By campaign" : definition.splitBy === "query" ? "By search" : "By channel"} note={compared ? "Pick one to see only its rows. Each part's usual level is its share of the eight weeks before, so the parts add up." : "Pick one to see only its rows."}>
          <table className={compared ? "table parts compared" : "table parts"}>
            <thead><tr><th scope="col">Part</th><th scope="col"><span className="hidden">Drawn to scale</span></th><th scope="col" className="num">{compared ? "Now" : definition.title}</th>{compared && <><th scope="col" className="num">Usual</th><th scope="col" className="num">Difference</th></>}</tr></thead>
            <tbody>
              {split.map((one) => (
                <tr key={one.label}>
                  <th scope="row"><button type="button" className="as-link" aria-pressed={part === one.label} onClick={() => setPart(part === one.label ? null : one.label)}>{one.label}</button></th>
                  <td><svg className="bar" aria-hidden="true"><rect className="whole" x="0" y="4" height="16" rx="3" width={`${(one.value / top) * 100}%`} /></svg></td>
                  <td className="num">{shown(card, one.value)}</td>
                  {one.usual !== null && <><td className="num">{shown(card, one.usual)}</td><td className="num">{way(one.difference)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      <Section title="Rows behind it" note={definition.id === "win_rate" ? "Every deal won or lost in the 90 days." : definition.id === "cost_per_qualified_lead" ? <>The spend. The leads are under <Link to={`/m/numbers?${new URLSearchParams({ metric: "qualified_leads", from: period.from, to: period.to })}`}>Qualified leads</Link>.</> : part ? `Only ${part}.` : undefined}>
        <Behinds key={part ?? ""} from={(after) => call("numberRows", { params: { metric: definition.id }, query: { ...period, after, part: part ?? undefined } })} unit={definition.unit} />
      </Section>
      <Section title="What it means">
        <p>{definition.text}</p>
        <p className="muted">
          Version {definition.version}. {definition.factKey ? "These words come from an approved fact." : "This is Groundroot's own wording, until someone approves a fact about it."}{" "}
          {brain && <Link to={definition.factKey ? `/m/brain?fact=${encodeURIComponent(definition.factKey)}` : "/m/brain"}>{definition.factKey ? "See the fact in Brain" : "Write your own in Brain"}</Link>}
        </p>
      </Section>
    </Detail>
  );
}

function BehindBridge({ part, bridge, back }: { part: keyof typeof PARTS; bridge: NonNullable<Body["bridge"]>; back: string }) {
  const value = part === "pushed" ? bridge.pushedValue : bridge[part];
  return (
    <Detail title={PARTS[part]} back={`${back}#bridge`}>
      <div><p className="card-value">{formatValue(value, "money", bridge.currency)}</p><p className="muted">{days(bridge.period)}</p></div>
      <List notes={bridge.notes} />
      <Section title="Deals behind it"><Behinds from={(after) => call("bridgeRows", { params: { part }, query: { ...bridge.period, after } })} unit="money" /></Section>
    </Detail>
  );
}

type Found = Awaited<ReturnType<typeof call<"numberRows">>>;
/** Rows a page at a time. Asking for more keeps what is there, also when it fails. */
function Behinds({ from, unit }: { from: (after?: string) => Promise<Found>; unit: "count" | "money" | "rate" }) {
  const [pages, setPages] = useState<Found[]>([]);
  const { busy, failure, run } = useAction();
  const next = pages.at(-1)?.next ?? undefined;
  const more = (after?: string) => run(async () => { const page = await from(after); setPages((old) => (after ? [...old, page] : [page])); });
  useEffect(() => { void more(); }, []); // Another number or part is another component, by its key.
  const rows = pages.flatMap((page) => page.rows);
  const [first] = pages;
  if (!first) return failure ? <ErrorNote failure={failure} retry={() => void more()} busy={busy} /> : <p role="status" className="muted">Loading the rows…</p>;
  if (rows.length === 0) return <p className="muted">There are no rows in these days.</p>;
  return (
    <>
      <p className="muted" role="status">{rows.length < first.total ? `Showing ${number(rows.length)} of ${plural(first.total, "row")}.` : plural(first.total, "row")}</p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Rows">
        <table className="table">
          <thead><tr><th scope="col">{rows[0]!.kind === "deal" ? "Deal" : rows[0]!.kind === "lead" ? "Company" : "What"}</th><th scope="col">Day</th>{unit !== "rate" && <th scope="col" className="num">{unit === "money" ? "Value" : "Count"}</th>}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="wrap">{row.title}{row.detail && <span className="muted under">{row.detail}</span>}</td>
                <td>{day(row.on)}</td>
                {unit !== "rate" && <td className="num">{formatValue(row.value, unit, first.currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failure && <ErrorNote failure={failure} />}
      {next && <div className="actions"><Button onClick={() => void more(next)} busy={busy} busyLabel="Loading…">Show more</Button></div>}
    </>
  );
}
