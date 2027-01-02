// A file of contacts, checked before the campaign uses it: a verdict, who was
// taken out and why, and the clean list to download.
import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call, download } from "../../web/api.ts";
import { Detail, List } from "../../web/behind.tsx";
import { number, plural, when } from "../../web/format.ts";
import { Button, Confirm, Load, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { FileForm } from "./file.tsx";
import { NotForReaders, usePage } from "./shared.tsx";
import type { Campaign } from "./words.ts";

type Checked = NonNullable<Returns<"campaignList">["list"]>;
export const VERDICT = { go: ["good", "Go"], fix: ["warn", "Fix"], stop: ["bad", "Stop"] } as const;

export function ListPage({ campaign }: { campaign: Campaign }) {
  const { body: { canEdit } } = usePage();
  const outreach = campaign.channel === "Cold email";
  return (
    <Detail title={`${campaign.name}: check a list`} back={`/m/campaigns?campaign=${campaign.id}${outreach ? "&view=outreach" : ""}`} to={outreach ? "the emails" : "the campaign"}>
      {canEdit ? <Whole id={campaign.id} /> : <NotForReaders />}
    </Detail>
  );
}

function Whole({ id }: { id: string }) {
  const found = useLoad("campaignList", { params: { id } });
  const { say } = useSignedIn();
  return (
    <>
      <p className="muted">Upload the people you plan to write to or invite. Groundroot takes out customers, open deals, people who opted out, competitors, your own team and anyone who is on it twice. They don't become contacts, and the file is deleted after one day.</p>
      <Load from={found} name="this list" rows={5}>{({ list }) => (
        <>
          {list && <Result key={list.id} id={id} list={list} reload={found.reload} />}
          <Section title={list ? "Check another file" : "Choose a file"} note={list ? "It takes the place of the list above." : undefined}>
            <FileForm label="File with your contacts" submit="Check this list" busyLabel="Checking every row…"
              hint="A CSV file with a column for Email, up to 5,000 rows. Columns for name, company, website, job title, employees and industry help too. Any order is fine."
              onFile={async (file) => { await call("checkList", { params: { id }, file }); await found.reload(); say("The list is checked."); }} />
          </Section>
        </>
      )}</Load>
    </>
  );
}

function Result({ id, list, reload }: { id: string; list: Checked; reload: () => Promise<void> }) {
  const { workspace, say } = useSignedIn();
  const [asks, setAsks] = useState(false);
  const [tone, word] = VERDICT[list.verdict];
  const { file } = list;
  return (
    <>
      <Section title={list.title} aside={<Tag tone={tone}>{word}</Tag>} note={`Checked ${when(list.checkedAt, workspace.timeZone)}.`}>
        <List notes={list.why} />
        <dl className="big-numbers">
          <div><dt>Rows in your file</dt><dd>{number(list.rows)}</dd></div>
          <div><dt>Left on the clean list</dt><dd>{number(list.left)}</dd></div>
          <div><dt>With a usable email</dt><dd>{number(list.usable)}</dd></div>
        </dl>
        {file ? (
          <>
            <div className="actions">
              {list.left > 0 && <Act name="Download the clean list" about="a CSV file" kind="main" busy="Getting it…" run={() => download("cleanList", "clean-list.csv", { id })} />}
              {file.outTotal > 0 && <Act name="Download what was taken out" about="a CSV file with the reasons" kind="plain" busy="Getting it…" run={() => download("takenOutList", "taken-out.csv", { id })} />}
              <Button kind="quiet" onClick={() => setAsks(true)}>Delete it now</Button>
            </div>
            <p className="muted">The file is deleted {when(list.expiresAt, workspace.timeZone)}. After that, only these counts stay.</p>
          </>
        ) : <p className="muted">The file is deleted, as promised, and only these counts are left. To use the list, upload it again.</p>}
      </Section>
      {list.out.length > 0 && (
        <Section title="Taken out">
          <Rows empty="" items={list.out.map((one) => ({ id: one.id, title: one.title, aside: number(one.count) }))} />
          {file && <details className="more"><summary>Show {plural(file.outTotal, "row")} and why</summary><People label="Rows taken out" rows={file.out} total={file.outTotal} why="Why it was taken out" /></details>}
        </Section>
      )}
      {list.marked.length > 0 && (
        <Section title="Still on the list, but look at them">
          <Rows empty="" items={list.marked.map((one) => ({ id: one.id, title: one.title, aside: number(one.count) }))} />
          {file && <details className="more"><summary>Show {plural(file.markedTotal, "row")}</summary><People label="Rows to look at" rows={file.marked} total={file.markedTotal} why="What to look at" /></details>}
        </Section>
      )}
      {list.notes.length > 0 && <Section title="What we couldn't check"><List notes={list.notes} /></Section>}
      {asks && (
        <Confirm title="Delete this list?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setAsks(false)} onYes={async () => { await call("deleteList", { params: { id } }); await reload(); say("The list is deleted."); }}>
          <p>The file and its counts go. Your own copy stays where it is.</p>
        </Confirm>
      )}
    </>
  );
}

function People({ label, rows, total, why }: { label: string; rows: NonNullable<Checked["file"]>["out"]; total: number; why: string }) {
  return (
    <>
      <div className="scroll" tabIndex={0} role="group" aria-label={label}>
        <table className="table">
          <thead><tr><th scope="col" className="num">Row</th><th scope="col">Who</th><th scope="col">{why}</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.n}><td className="num">{number(row.n)}</td><td>{row.who ?? row.email ?? row.company ?? "Not shown"}<span className="muted under">{[row.who && row.email, (row.who || row.email) && row.company].filter(Boolean).join(" · ")}</span></td><td className="wrap">{row.say}</td></tr>)}</tbody>
        </table>
      </div>
      {total > rows.length && <p className="muted">These are the first {number(rows.length)}. The download has all of them.</p>}
    </>
  );
}
