// The list itself. Whose it is stands in the address, so it can be linked to.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { LONGEST_SNOOZE_DAYS } from "../../core/api/followups.ts";
import { addDays } from "../../core/dates.ts";
import { Act } from "../../web/act.tsx";
import { call } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { day, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Dialog, Empty, LateNote, Load, Section } from "../../web/parts.tsx";
import { useCanOpen, useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { Initial } from "../accounts/initial.tsx";
import { detailOf, KIND_ORDER, KINDS, kindsInWords, nameOf, type Item, type List } from "./words.ts";

const REFRESH_MS = 30 * 60_000;
export type Cleared = { item: string; name: string; said: string };

export function FollowupList({ came }: { /** The list that the page came with. */ came: List | null }) {
  const [query] = useSearchParams();
  const who = query.get("who") ?? undefined;
  const loaded = useLoad("followups", { query: { who } }, undefined, true, came);
  const { reload } = loaded;
  const [cleared, setCleared] = useState<Cleared | null>(null);
  // Only while someone is looking.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  const clear = async (one: Cleared) => { await reload(); setCleared(one); };
  return (
    <>
      {cleared && <Undo key={cleared.item} cleared={cleared} onBack={async () => { await reload(); setCleared(null); }} />}
      <Load from={loaded} name="your follow-ups" rows={6}>{(list) => <Shown list={list} onCleared={clear} />}</Load>
    </>
  );
}

/** The row someone acted on is gone, so the keyboard goes on from here. */
export function Undo({ cleared, onBack }: { cleared: Cleared; onBack: () => Promise<void> }) {
  const { say } = useSignedIn();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div ref={box} tabIndex={-1} className="undo-bar" role="group" aria-label={`${cleared.name}: ${cleared.said}`}>
      <Icon name="good" />
      <span><strong>{cleared.name}:</strong> {cleared.said}</span>
      <Act name="Put it back" about={cleared.name} busy="Putting it back…" run={async () => { await call("unmarkFollowup", { body: { item: cleared.item } }); say("It's back on the list."); await onBack(); }} />
    </div>
  );
}

function Shown({ list, onCleared }: { list: List; onCleared: (one: Cleared) => Promise<void> }) {
  const { isOwner, workspace } = useSignedIn();
  const { state, linked, who, items, total, people } = list;
  if (state !== "ok") return <CantKnow list={list} />;
  if (who === "mine" && !linked) {
    return (
      <Empty icon="crm" title="We don't know yet who you are in the CRM" action={isOwner && <div className="actions"><Link className="button main" to="/m/follow-ups/setup">Say who is who</Link><Link className="button plain" to="?who=all">See everyone's</Link></div>}>
        Your list has the customers of the CRM owner with your email address, and there is none. {isOwner ? "You can pick who you are." : "Ask an owner of this workspace to link you to your name in the CRM, under Follow-ups, Who is who."}
      </Empty>
    );
  }
  return (
    <>
      {list.late && list.through && <LateNote title="Some of this may be out of date.">Your tools last told us everything on {when(list.through, workspace.timeZone)}. What happened after that isn't counted, so nobody is on the list because of it.</LateNote>}
      {list.rulesFrom === "unreadable" && <LateNote title="The numbers in your rules can't be used.">So the list follows the standard ones. {isOwner ? <Link to="/m/follow-ups/setup">Set them again</Link> : "An owner can set them again."}</LateNote>}
      {(items.length > 0 || people) && (
        <div className="inbox-head">
          {items.length > 0 && (
            <div>
              <p className="report-main">{plural(total, "customer")} to get back to.</p>
              {(total > items.length || !list.canMark) && <p className="muted">{total > items.length && `The first ${items.length} are shown.`}{!list.canMark && " To mark one as done, you need the editor role. An owner can change that."}</p>}
            </div>
          )}
          {people && <Whose people={people} who={who} linked={linked} />}
        </div>
      )}
      {items.length === 0 && (
        <Empty icon="good" title="Nobody is waiting">{who === "all" ? "Everyone who wrote has an answer, someone got in touch with each new lead, each meeting" : "Everyone on your list who wrote has an answer, each meeting"} has something after it, and no open deal has gone quiet, as far as your CRM shows.</Empty>
      )}
      {KIND_ORDER.map((kind) => {
        const own = items.filter((one) => one.kind === kind);
        return own.length > 0 && <Section key={kind} title={KINDS[kind].title} note={KINDS[kind].note(list.rules)}><Items items={own} list={list} onCleared={onCleared} /></Section>;
      })}
      {!list.noShows && (list.silent.length > 0
        ? <p className="muted">We can't know who didn't come to a meeting, because {names(list.silent)} {list.silent.length > 1 ? "don't" : "doesn't"} tell us. A meeting that a guest missed may stand under {KINDS.meeting.title}.</p>
        : <p className="muted">We can't know who didn't come to a meeting, because your CRM's meetings aren't copied. A calendar doesn't say it. {isOwner ? "You" : "An owner"} can choose to copy them in Connections, under your CRM.</p>)}
      {!list.sample && list.through && <p className="muted">{list.crms.length > 0 ? names(list.crms) : "Your CRM"} {list.crms.length > 1 ? "are" : "is"} read every few hours, not all the time. This is what we saw on {when(list.through, workspace.timeZone)}.</p>}
      <How list={list} />
    </>
  );
}

const names = (all: readonly string[]): string => new Intl.ListFormat("en-US").format(all);
function CantKnow({ list: { state, missing } }: { list: List }) {
  const { isOwner } = useSignedIn();
  const canOpen = useCanOpen();
  const fix = (words: string) => isOwner && canOpen("connections") && <Link className="button main" to="/m/connections">{words}</Link>;
  if (state === "reading") return <Empty icon="later" title="Your CRM's activity is still coming in">The first time can take a few hours. Until all of it is here, we can't know who got an answer, so nobody is listed.</Empty>;
  if (state === "none") {
    return (
      <Empty icon="connections" title="We can't tell who is waiting" action={fix("Open Connections")}>
        For this list, Groundroot has to see when your team last emailed, called and met each customer. Only HubSpot or Salesforce, connected with a key, tells us that. Uploaded files don't, and Attio and Pipedrive don't give us their emails.
      </Empty>
    );
  }
  return (
    <Empty icon="connections" title="We can't tell who is waiting" action={fix("Choose what to copy")}>
      Your CRM doesn't share {kindsInWords(missing)} with Groundroot. Someone may well have answered, so nobody is listed here. {isOwner ? "In Connections, under your CRM, choose which activity to copy." : "An owner can choose to copy them in Connections, under your CRM."} We copy that something took place, who it was with and its title, and never what was written or said.
    </Empty>
  );
}

export function Whose({ people, who, linked }: { people: NonNullable<List["people"]>; who: string; linked: boolean }) {
  const navigate = useNavigate();
  const options = [...(linked ? [{ value: "mine", label: "Mine" }] : []), { value: "all", label: "Everyone's" }, ...people.map(({ id, name }) => ({ value: id, label: name }))];
  return <div className="whose"><SelectField name="who" label="Whose list" options={options} value={who} onChange={(next) => void navigate(`?${new URLSearchParams({ who: next })}`)} /></div>;
}

function Items({ items, list, onCleared }: { items: Item[]; list: List; onCleared: (one: Cleared) => Promise<void> }) {
  const canOpen = useCanOpen();
  const { say } = useSignedIn();
  const [later, setLater] = useState<Item | null>(null);
  const settle = async (one: Item, until: string | null) => {
    await call("markFollowup", { body: { item: one.item, action: until ? "snooze" : "done", until } });
    const said = until ? `off the list until ${day(until)}.` : "done.";
    say(`${nameOf(one)}: ${said}`);
    await onCleared({ item: one.item, name: nameOf(one), said });
  };
  return (
    <>
      <ul className="inbox">
        {items.map((one) => (
          <li key={one.item}>
            <Initial of={nameOf(one)} />
            <div className="inbox-text">
              <span className="row-title">{one.company && canOpen("accounts") ? <Link to={`/m/accounts?${new URLSearchParams({ company: one.company.id })}`}>{one.company.name}</Link> : nameOf(one)}</span>
              <span className="muted">{detailOf(one)}</span>
              {one.owners && <span className="muted owner"><Icon name="crm" size={14} />{one.owners.length > 0 ? one.owners.join(", ") : "Nobody owns it in the CRM"}</span>}
            </div>
            {list.canMark && <div className="actions"><Act name="Done" about={nameOf(one)} kind="plain" busy="Saving…" run={() => settle(one, null)} /><Button kind="quiet" label={`Later: ${nameOf(one)}`} onClick={() => setLater(one)}><Icon name="later" size={15} />Later</Button></div>}
          </li>
        ))}
      </ul>
      {later && (
        <Dialog title={`Remind me later: ${nameOf(later)}`} onClose={() => setLater(null)}>
          <Form submit="Take it off until then" busyLabel="Saving…" onCancel={() => setLater(null)} onSubmit={async (read) => { await settle(later, read("until")); setLater(null); }}>
            <Field name="until" type="date" label="Back on the list on" defaultValue={addDays(list.today, 3)} min={addDays(list.today, 1)} max={addDays(list.today, LONGEST_SNOOZE_DAYS)} hint="It comes back sooner if the customer writes and gets no answer." />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function How({ list: { rules } }: { list: List }) {
  const { isOwner } = useSignedIn();
  return (
    <details className="more">
      <summary>How this list works</summary>
      <ul className="notes">
        <li>It only knows what your CRM, your calendars and your recorded calls show. An email from a phone that isn't connected to the CRM is missing here, so press Done if you already got back to someone.</li>
        <li>Accepted invitations and automatic replies don't count as an answer. Notes and tasks don't either.</li>
        <li>Business days are Monday to Friday, and working hours are 9 to 5 on those days, in this workspace's time zone. So a lead that comes in at night starts to wait in the morning. We don't know your holidays.</li>
        <li>An answer to a new lead is the first email, call or meeting with them or their company. One without an email address or a company can't be matched to anything, so it isn't listed.</li>
        <li>This list goes by who owns the deal, and not by who owns a contact. So a new lead is on someone's own list only if there is an open deal with that company. The others are on everyone's list, which owners of this workspace see.</li>
        <li>Done takes a customer off right away. An open deal comes back if it stays quiet for {plural(rules.quietDays, "more day")}.</li>
        <li>Nothing is sent to the customer or changed in your CRM.</li>
        {isOwner && <li><Link to="/m/follow-ups/setup">Change the number of days and hours, or who is who</Link></li>}
      </ul>
    </details>
  );
}
