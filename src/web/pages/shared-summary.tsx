// /shared-summary#<token>: one approved leadership summary, for someone without an account.
import { SummaryText } from "../../modules/leadership-summary/text.tsx";
import { day, when } from "../format.ts";
import { Button, Load, PageHead } from "../parts.tsx";
import { useLoad } from "../use.ts";
import { WithToken } from "./shared.tsx";

export default function SharedSummary() {
  return <WithToken>{(token) => <Opened key={token} token={token} />}</WithToken>;
}

function Opened({ token }: { token: string }) {
  const shared = useLoad("sharedSummary", { body: { token } });
  const { data } = shared;
  return (
    <>
      <PageHead title={data ? `${data.workspaceName}: leadership summary` : "Leadership summary"} lead={data ? `Approved on ${day(data.approvedOn)}.` : undefined} />
      <Load from={shared} name="the summary">
        {(summary) => (
          <article className="summary" aria-label={`Leadership summary of ${summary.month}`}>
            <h2 className="no-print">{summary.month}</h2>
            <h2 className="print-only">{summary.workspaceName}: leadership summary, {summary.month}</h2>
            <SummaryText of={summary} frozenOn={summary.frozenOn} />
            <div className="actions"><Button onClick={() => window.print()}>Print or save as PDF</Button></div>
            <p className="muted">
              {summary.namesHidden && "Customer names are hidden. "}
              This private link works until {when(summary.expiresAt, Intl.DateTimeFormat().resolvedOptions().timeZone)}. Please don't pass it on.
            </p>
          </article>
        )}
      </Load>
    </>
  );
}
