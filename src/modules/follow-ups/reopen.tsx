// Lost deals whose reason has changed: what they said then, what is different
// now, and a draft to start from.
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { LONGEST_SNOOZE_DAYS } from "../../core/api/followups.ts";
import { addDays } from "../../core/dates.ts";
import type { Returns } from "../../core/contract.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { day, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Dialog, Empty, Load } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Initial } from "../accounts/initial.tsx";
import { Undo, type Cleared } from "./list.tsx";

type View = Returns<"reopens">;
type Item = View["items"][number];

export function Reopen({ came }: { came: View | null }) {
  const loaded = useLoad("reopens", undefined, undefined, true, came);
  const [cleared, setCleared] = useState<Cleared | null>(null);
  const { reload } = loaded;
  return (
    <>
      {cleared && <Undo key={cleared.item} cleared={cleared} onBack={async () => { await reload(); setCleared(null); }} />}
      <Load from={loaded} name="the lost deals" rows={5}>{(view) => <Shown view={view} onCleared={async (one) => { await reload(); setCleared(one); }} />}</Load>
    </>
  );
}

function Shown({ view, onCleared }: { view: View; onCleared: (one: Cleared) => Promise<void> }) {
  const canOpen = useCanOpen();
  const { say, isOwner } = useSignedIn();
  const navigate = useNavigate();
  const [later, setLater] = useState<Item | null>(null);
  const { items, total, all, canMark } = view;
  if (!view.linked) return <Empty icon="crm" title="We don't know yet who you are in the CRM">Here are the lost deals of the CRM owner with your email address, and there is none. Ask an owner of this workspace to link you to your name in the CRM, under Follow-ups, Who is who.</Empty>;
  const settle = async (one: Item, until: string | null) => {
    await call("markFollowup", { body: { item: one.item, action: until ? "snooze" : "done", until } });
    const said = until ? `off the list until ${day(until)}.` : "done.";
    say(`${one.company.name}: ${said}`);
    await onCleared({ item: one.item, name: one.company.name, said });
  };
  const draft = async (one: Item) => { const { id } = await call("draftReopen", { body: { item: one.item } }); void navigate(`/m/write?${new URLSearchParams({ draft: id })}`); };
  return (
    <>
      {items.length === 0
        ? <Empty icon="deal" title="No lost deal is worth another look now">{all?.lost === 0 ? "No deal in your CRM was lost between 60 days and two years ago." : "A lost deal shows up here once the feature they missed is live, the date they named has come, or the company gets active again."}</Empty>
        : <p className="report-main">{plural(total, "lost deal")} worth another look.</p>}
      {(total > items.length || (!canMark && items.length > 0)) && <p className="muted">{total > items.length && `The first ${items.length} are shown.`}{!canMark && " To mark one as done, you need the editor role. An owner can change that."}</p>}
      {items.length > 0 && (
        <ul className="inbox again">
          {items.map((one) => (
            <li key={one.item}>
              <Initial of={one.company.name} />
              <div className="inbox-text">
                <span className="row-title">{canOpen("accounts") ? <Link to={`/m/accounts?${new URLSearchParams({ company: one.company.id })}`}>{one.company.name}</Link> : one.company.name}</span>
                <span className="muted">{[one.deal.name, one.deal.value, `lost ${day(one.lostOn)}`].filter(Boolean).join(", ")}</span>
                <ul className="bullets">{one.changes.map((change) => <li key={change.says}><strong>{change.says}</strong></li>)}</ul>
                <p>{one.reason !== null ? <>The reason then: {one.reason}</> : one.reasonHidden ? "Your role doesn't see the reason. An owner can let readers see calls, in Settings." : "Your CRM has no reason for it."}</p>
                {one.quote && <p>Last quote, {day(one.quote.on)}: <q>{one.quote.text}</q></p>}
                {one.owner && <span className="muted owner"><Icon name="crm" size={14} />{one.owner}</span>}
              </div>
              {canMark && (
                <div className="actions">
                  {canOpen("write") && <Act name="Start a draft" about={one.company.name} kind="plain" busy="Starting…" run={() => draft(one)} />}
                  <Act name="Done" about={one.company.name} kind="plain" busy="Saving…" run={() => settle(one, null)} />
                  <Button kind="quiet" label={`Later: ${one.company.name}`} onClick={() => setLater(one)}><Icon name="later" size={15} />Later</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {all && all.lost > 0 && (
        <ul className="notes">
          {all.noReason > 0 && <li>{all.noReason === 1 ? "1 lost deal has" : `${all.noReason} lost deals have`} no reason in your CRM. {isOwner && canOpen("connections") ? <Link to="/m/connections">Pick the field that holds it, in the settings of your CRM</Link> : "An owner can pick the field that holds it in Connections, in the settings of your CRM."}</li>}
          {all.notLive > 0 && <li>{all.notLive === 1 ? "1 lost deal is" : `${all.notLive} lost deals are`} left out, because the feature they missed isn't live, or the Playbook doesn't know it. {canOpen("brain") && <Link to="/m/brain">Open the Brain</Link>}</li>}
          {all.optedOut > 0 && <li>{all.optedOut === 1 ? "1 is" : `${all.optedOut} are`} left out, because someone there asked not to be contacted.</li>}
        </ul>
      )}
      <details className="more">
        <summary>How this list works</summary>
        <ul className="notes">
          <li>It has deals lost between 60 days and two years ago, without a newer deal with the same company.</li>
          <li>A feature counts once your approved facts say that it is live. If one fact says something else, it doesn't.</li>
          <li>A date counts if the reason in your CRM names one, such as “ask again in May”.</li>
          <li>A company counts as active by the same rule as in Signals.</li>
          <li>Done takes a deal off for good, unless a later date comes or the company gets active again.</li>
          <li>A draft is the outline of a recipe, made without AI. Nothing is sent, and nothing changes in your CRM.</li>
        </ul>
      </details>
      {later && (
        <Dialog title={`Remind me later: ${later.company.name}`} onClose={() => setLater(null)}>
          <Form submit="Take it off until then" busyLabel="Saving…" onCancel={() => setLater(null)} onSubmit={async (read) => { await settle(later, read("until")); setLater(null); }}>
            <Field name="until" type="date" label="Back on the list on" defaultValue={addDays(view.today, 30)} min={addDays(view.today, 1)} max={addDays(view.today, LONGEST_SNOOZE_DAYS)} hint="It comes back sooner if something else changes." />
          </Form>
        </Dialog>
      )}
    </>
  );
}
