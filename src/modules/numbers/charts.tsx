// Charts as plain SVG. Sizes are attributes, because our content rules block
// inline styles. Every value is also written out next to or under the chart.
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { formatValue } from "../../metrics/format.ts";
import { day } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Tag } from "../../web/parts.tsx";
import type { Body } from "./output.ts";

type Card = Body["cards"][number];
/** What a line of weeks needs. Follow-ups draws one from its own weeks. */
export type Trend = { definition: Pick<Card["definition"], "unit">; currency: string | null; trend: Pick<Card["trend"][number], "weekStart" | "value" | "complete">[] };
/** What a week by week chart needs. Reports have some that aren't on the Numbers page. */
export type Weekly = Trend & { definition: Pick<Card["definition"], "title">; comparison: Pick<Card["comparison"], "usual"> };
export const shown = (card: Omit<Trend, "trend">, value: number | null): string => (value === null ? "Not known" : formatValue(value, card.definition.unit, card.currency));

/** In words what the small line shows. */
export function trendInWords(card: Trend): string {
  const known = card.trend.filter((point) => point.value !== null);
  if (known.length < 2) return "Not enough weeks for a trend yet.";
  const values = known.map((point) => point.value!);
  return `The last ${known.length} weeks, from ${shown(card, values[0]!)} to ${shown(card, values.at(-1)!)}. Lowest ${shown(card, Math.min(...values))}, highest ${shown(card, Math.max(...values))}.`;
}

export function TrendLine({ card }: { card: Trend }) {
  const { trend } = card;
  const known = trend.flatMap((point, i) => (point.value === null ? [] : [{ i, value: point.value }]));
  if (known.length < 2) return null;
  const top = Math.max(...known.map((point) => point.value), 0) || 1;
  const x = (i: number) => 2 + (i * 154) / Math.max(1, trend.length - 1);
  const y = (value: number) => 34 - (value / top) * 28;
  // A week we know nothing about leaves a gap instead of a line across it.
  const path = known.map(({ i, value }, n) => `${n > 0 && known[n - 1]!.i === i - 1 ? "L" : "M"}${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join("");
  const last = known.at(-1)!;
  return (
    <svg className="trend" viewBox="0 0 160 40" role="img" aria-label={trendInWords(card)}>
      <path className="line" d={path} />
      <circle cx={x(last.i)} cy={y(last.value)} r="3" />
    </svg>
  );
}

const VERDICTS: Partial<Record<Card["comparison"]["state"], ["up" | "down" | "level", string]>> = { above: ["up", "Above usual"], below: ["down", "Below usual"], usual: ["level", "As usual"] };
/** The judgment in two words, beside one large number. */
export function Verdict({ state }: { state: Card["comparison"]["state"] }) {
  const verdict = VERDICTS[state];
  return verdict ? <span className={`verdict ${state}`}><Icon name={verdict[0]} size={14} />{verdict[1]}</span> : null;
}

/** The same judgment under a number, where the sentence says it already. Only the sign is added. */
export function Against({ state, children }: { state: Card["comparison"]["state"]; children: ReactNode }) {
  const verdict = VERDICTS[state];
  return <p className="against">{verdict && state !== "usual" && <Icon name={verdict[0]} size={14} />}{children}</p>;
}

/** One number with its change and its last weeks. Home shows a few of the same. */
export function NumberCard({ card, to, goal }: { card: Card; to: string | null; goal?: ReactNode }) {
  const { definition, value, comparison, late, complete } = card;
  const unusual = comparison.state === "above" || comparison.state === "below";
  return (
    <article className={unusual ? "card unusual" : "card"}>
      <h3>{to ? <Link to={to}>{definition.title}</Link> : definition.title}</h3>
      {value === null ? <p className="card-none">Not known</p> : <p className="card-value">{shown(card, value)}</p>}
      <Against state={value === null ? "unknown" : comparison.state}>{value === null ? card.notes[0] ?? comparison.say : comparison.say}</Against>
      {goal}
      <TrendLine card={card} />
      {(card.sample || late || (!complete && value !== null)) && <p className="actions">{card.sample && <Tag>Sample</Tag>}{late && <Tag tone="warn">Late</Tag>}{!complete && value !== null && <Tag>Not complete</Tag>}</p>}
    </article>
  );
}

/** Weeks as columns, with the usual level as a line. A button under it opens every value in a table. */
export function WeekColumns({ card, table = true }: { card: Weekly; /** Without it, only the first and the last week are named. The picture says the rest in words. */ table?: boolean }) {
  const { trend, comparison, definition } = card;
  const [at, setAt] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const usual = comparison.usual;
  const top = Math.max(...trend.map((point) => point.value ?? 0), usual ?? 0) || 1;
  // Beside a headline it is the picture of the page, so it is taller there.
  const floor = table ? 150 : 250;
  const y = (value: number) => floor - (value / top) * (floor - 14);
  const slot = 600 / trend.length;
  const point = at === null ? null : trend[at]!;
  return (
    <figure className="weeks">
      <figcaption>
        {/* The picture's own words and the table say the same, so this is not read out again. */}
        <span aria-hidden="true">{point ? <><strong>{shown(card, point.value)}</strong> in the week of {day(point.weekStart)}{!point.complete && ", not complete"}</> : usual === null ? "One column for each week." : `The dashed line is the usual level, ${formatValue(usual, definition.unit, card.currency)}.`}</span>
      </figcaption>
      <svg viewBox={`0 0 600 ${floor + 2}`} role="img" aria-label={`${definition.title}, week by week. ${trendInWords(card)}`} onPointerLeave={() => setAt(null)}>
        {table && [14, 59, 105].map((height) => <line key={height} className="grid" x1="0" x2="600" y1={height} y2={height} />)}
        <line className="base" x1="0" x2="600" y1={floor} y2={floor} />
        {trend.map(({ weekStart, value, complete }, i) => {
          const height = value === null ? 0 : Math.max(value > 0 ? 2 : 0, floor - y(value));
          const width = Math.min(56, slot * 0.62);
          const left = i * slot + (slot - width) / 2;
          return (
            <g key={weekStart} className={at === i || (at === null && i === trend.length - 1) ? "on" : undefined} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
              <rect className="hit" x={i * slot} y="0" width={slot} height={floor} />
              {height > 0 && <path className={complete ? "column" : "column open"} d={column(left, floor - height, width, height)} />}
            </g>
          );
        })}
        {usual !== null && <line className="usual" x1="0" x2="600" y1={y(usual)} y2={y(usual)} />}
      </svg>
      <p className="week-ends" aria-hidden="true"><span>{day(trend[0]!.weekStart)}</span><span>{day(trend.at(-1)!.weekStart)}</span></p>
      {table && <p className="actions"><Button kind="quiet" expanded={open} onClick={() => setOpen(!open)}>Show as table<Icon name="more" /></Button></p>}
      {table && open && <div className="scroll" tabIndex={0} role="region" aria-label="Every week in a table">
        <table className="table">
          <caption className="hidden">{definition.title}, week by week</caption>
          <thead><tr><th scope="col">Week of</th>{trend.map((item) => <th key={item.weekStart} scope="col" className="num">{day(item.weekStart).replace(/, \d+$/, "")}</th>)}</tr></thead>
          <tbody><tr><th scope="row">{definition.title}</th>{trend.map((item) => <td key={item.weekStart} className="num">{item.value === null ? "No data" : shown(card, item.value)}{!item.complete && item.value !== null && <><span aria-hidden="true">*</span><span className="hidden"> not complete</span></>}</td>)}</tr></tbody>
        </table>
      </div>}
      {table && open && trend.some((item) => !item.complete && item.value !== null) && <p className="hint">* Not complete: the tool can still add to this week.</p>}
    </figure>
  );
}
/** Round at the top, square on the baseline. */
const column = (x: number, y: number, width: number, height: number) => {
  const r = Math.min(1.5, height, width / 2);
  return `M${x} ${y + height}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + width - r}Q${x + width} ${y} ${x + width} ${y + r}V${y + height}Z`;
};

const STEPS = [
  { part: "new", title: "New", sign: "+" }, { part: "raised", title: "Raised", sign: "+" }, { part: "lowered", title: "Lowered", sign: "−" },
  { part: "won", title: "Won", sign: "−" }, { part: "lost", title: "Lost", sign: "−" },
] as const;

/** The pipeline bridge: a table whose middle column is the chart, so the two can't disagree. */
export function BridgeTable({ bridge, link }: { bridge: NonNullable<Body["bridge"]>; link: (part: string) => string }) {
  const money = (value: number) => formatValue(value, "money", bridge.currency);
  let level = bridge.openAtStart;
  const steps = STEPS.map((step) => {
    const before = level;
    level += step.sign === "+" ? bridge[step.part] : -bridge[step.part];
    return { ...step, from: Math.min(before, level), size: bridge[step.part] };
  });
  const top = Math.max(bridge.openAtStart, ...steps.map((step) => step.from + step.size), 1);
  const bar = (kind: string, from: number, size: number) => (
    <svg className="bar" aria-hidden="true">
      <rect className={kind} x={`${(from / top) * 100}%`} width={`${(size / top) * 100}%`} y="8" height="8" rx="1" />
    </svg>
  );
  return (
    <table className="table bridge">
      <caption className="hidden">How the open pipeline went from its value at the start to its value at the end</caption>
      <thead><tr><th scope="col">What happened</th><th scope="col"><span className="hidden">Drawn to scale</span></th><th scope="col" className="num">Value</th></tr></thead>
      <tbody>
        <tr><th scope="row">Open at the start</th><td>{bar("whole", 0, bridge.openAtStart)}</td><td className="num"><strong>{money(bridge.openAtStart)}</strong></td></tr>
        {steps.map(({ part, title, sign, from, size }) => (
          <tr key={part}>
            <th scope="row">{size > 0 ? <Link to={link(part)}>{title}</Link> : title}</th>
            <td>{size > 0 && bar(sign === "+" ? "in" : "out", from, size)}</td>
            <td className="num">{size > 0 ? `${sign}${money(size)}` : money(0)}</td>
          </tr>
        ))}
        <tr><th scope="row">Open at the end</th><td>{bar("whole", 0, bridge.openAtEnd)}</td><td className="num"><strong>{money(bridge.openAtEnd)}</strong></td></tr>
      </tbody>
    </table>
  );
}
