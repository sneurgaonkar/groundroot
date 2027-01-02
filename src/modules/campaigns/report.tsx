// One campaign from the ad to the deal: the plan next to what happened, how far
// people got, and who is still waiting for a meeting.
import type { Returns } from "../../core/contract.ts";
import { formatValue } from "../../metrics/format.ts";
import { Detail, List } from "../../web/behind.tsx";
import { day, number, plural, when } from "../../web/format.ts";
import { LateNote, Load, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { usePage } from "./shared.tsx";
import type { Campaign } from "./words.ts";

type Data = Returns<"campaignReport">;
const share = (value: number | null): string => (value === null ? "–" : formatValue(value, "rate", null));

export function Report({ campaign }: { campaign: Campaign }) {
  const found = useLoad("campaignReport", { params: { id: campaign.id } }, String(campaign.version));
  return (
    <Detail title={`${campaign.name}: the full report`} back={`/m/campaigns?campaign=${campaign.id}`} to="the campaign">
      <Load from={found} name="this report" rows={6}>{(data) => <Whole data={data} status={campaign.status} />}</Load>
    </Detail>
  );
}

function Whole({ data, status }: { data: Data; status: Campaign["status"] }) {
  const { workspace } = useSignedIn();
  const { body: { canEdit } } = usePage();
  const write = (value: number | null, unit: Data["plan"][number]["unit"]) => (value === null ? "–" : unit === "days" ? plural(value, "day") : formatValue(value, unit, data.currency));
  const people = data.steps.find((step) => step.id === "people")!.value;
  const { waiting, deals } = data;
  return (
    <>
      {data.late && <LateNote title="Late: some of this is older than it should be.">The numbers below are the last ones we got.</LateNote>}
      <p className="muted">Everything with this campaign's names so far, up to two years back.{data.asOf && ` The data is from ${when(data.asOf, workspace.timeZone)}.`}</p>
      <Section title="Plan and result" note={canEdit ? "To change the plan, go back to the campaign and press Edit." : undefined}>
        <Table label="Plan and result" head={["", "Plan", "So far", "Of the plan"]} rows={data.plan.map((row) => ({ id: row.id, title: row.title, say: row.say, cells: [write(row.planned, row.unit), write(row.value, row.unit), share(row.share)] }))} />
      </Section>
      <Section title="From the ad to the deal" note="Each person counts once at each step. Only what your CRM can prove is counted as coming from this campaign.">
        <Table label="From the ad to the deal" head={["Step", "How many", "Of the people"]} rows={data.steps.map((step) => ({ id: step.id, title: step.title, say: step.say, cells: [write(step.value, "count"), share(step.share)] }))} />
      </Section>
      {data.more.map((more) => (
        <Section key={more.id} title={more.title} note={more.note}>
          <Table label={more.title} head={["Step", "How many"]} rows={more.rows.map((row) => ({ id: row.id, title: row.title, say: row.say, cells: [write(row.value, row.unit)] }))} />
        </Section>
      ))}
      <div className="columns pair">
      <Section title="No meeting yet" note={waiting && waiting.total > 0 ? `${plural(waiting.total, "person", "people")} without a meeting, a call or a deal so far. The longest waiting come first.` : undefined}>
        {waiting === null ? <p className="muted">{data.waitingSay}</p> : (
          <>
            <Rows empty={people ? "Everyone who came had a meeting, a call or a deal." : status === "planned" ? "People show here once it runs." : "Nobody came from this campaign yet."}
              items={waiting.rows.map((row) => ({ id: row.id, title: row.company ?? row.person ?? "No company given", detail: [row.company && row.person, row.employees !== null && plural(row.employees, "employee"), row.segment].filter(Boolean).join(" · ") || "Size not known", aside: <>{day(row.since)}, {row.days === 0 ? "today" : `${plural(row.days, "day")} ago`}</> }))} />
            {waiting.total > waiting.rows.length && <p className="muted">These are the first {number(waiting.rows.length)}. The others came later.</p>}
          </>
        )}
      </Section>
      {data.sizes.length > 0 && <Section title="Company size" note="Of everyone who left their details."><Rows empty="" items={data.sizes.map((size) => ({ id: size.label, title: size.label, aside: plural(size.people, "person", "people") }))} /></Section>}
      </div>
      {deals && deals.total > 0 && (
        <Section title="Deals that came from it" note={`${formatValue(deals.open, "money", data.currency)} open, ${formatValue(deals.won, "money", data.currency)} won.`}>
          <Rows empty="" items={deals.rows.map((deal) => ({ id: deal.id, title: deal.name, detail: [deal.company !== deal.name && deal.company, deal.stage, `since ${day(deal.on)}`].filter(Boolean).join(" · "), aside: <>{deal.state !== "open" && <Tag tone={deal.state === "won" ? "good" : "plain"}>{deal.state === "won" ? "Won" : "Lost"}</Tag>}{deal.amount === null ? "No amount" : formatValue(deal.amount, "money", deal.currency)}</> }))} />
          {deals.total > deals.rows.length && <p className="muted">These are the newest {number(deals.rows.length)} of {number(deals.total)}.</p>}
        </Section>
      )}
      {data.notes.length > 0 && <Section title="Good to know"><List notes={data.notes} /></Section>}
    </>
  );
}

function Table({ label, head, rows }: { label: string; head: string[]; rows: { id: string; title: string; say: string; cells: string[] }[] }) {
  return (
    <div className="scroll" tabIndex={0} role="group" aria-label={label}>
      <table className="table report-table">
        <thead><tr>{head.map((one, i) => <th key={one} scope="col" className={i === 0 ? undefined : "num"}>{one || <span className="hidden">What</span>}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.title}<span className="muted under">{row.say}</span></th>{row.cells.map((cell, i) => <td key={head[i + 1]} className="num">{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
