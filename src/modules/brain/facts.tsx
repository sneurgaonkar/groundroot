import { type ReactNode, useDeferredValue, useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { call } from "../../web/api.ts";
import { day, dayOf, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, Dialog, LateNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { EditFact } from "./edit.tsx";
import { Acts, Details, Internal, SayLine, useBrain } from "./shared.tsx";
import { DEFINITIONS, type Fact, detailsOf, nameOf, TYPE_ICONS, TYPE_ORDER, TYPES } from "./words.ts";

function Sources({ fact }: { fact: Fact }) {
  const { timeZone } = useSignedIn().workspace;
  return (
    <ul className="sources">
      {fact.sources.map((source, i) => (
        <li key={i}>
          {source.quote && <blockquote>{source.quote}</blockquote>}
          <span className="muted">{source.link ? <a href={source.link} target="_blank" rel="noopener noreferrer">{source.label}</a> : source.label}, {dayOf(source.seenAt, timeZone)}</span>
        </li>
      ))}
    </ul>
  );
}

function History({ fact, onClose }: { fact: Fact; onClose: () => void }) {
  const { timeZone } = useSignedIn().workspace;
  const history = useLoad("factHistory", { params: { id: fact.id } });
  return (
    <Dialog title={`History of ${nameOf(fact.key)}`} onClose={onClose}>
      <div className="stack">
        <Load from={history} name="the history">
          {({ versions }) => (
            <ol className="versions">
              {versions.map((version) => (
                <li key={version.id}>
                  <Tag tone={version.status === "approved" ? "good" : version.status === "draft" ? "warn" : "plain"}>{version.status === "approved" ? "In use" : version.status === "draft" ? "Draft" : version.approvedAt ? "Replaced or retired" : "Never approved"}</Tag>
                  {version.audience === "internal" && <Internal />}
                  <p>{version.statement}</p>
                  {version.sayLine && <p>Line to say: {version.sayLine}</p>}
                  <Details of={version.key} value={version.value} />
                  <p className="muted">{version.approvedAt ? `Approved by ${version.approvedByName ?? "someone who has left"} on ${dayOf(version.approvedAt, timeZone)}` : `Written on ${dayOf(version.createdAt, timeZone)}`}</p>
                </li>
              ))}
            </ol>
          )}
        </Load>
        <div className="actions"><Button onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}

function FactCard({ fact, marked, children }: { fact: Fact; marked?: boolean; children?: ReactNode }) {
  const { body } = useBrain();
  const { timeZone } = useSignedIn().workspace;
  const due = fact.status === "approved" && fact.reviewBy !== null && fact.reviewBy < body.today;
  const about = [
    fact.approvedAt && `Approved by ${fact.approvedByName ?? "someone who has left"} on ${dayOf(fact.approvedAt, timeZone)}`,
    fact.owner && `Kept by ${fact.owner.name}`, fact.reviewBy && `${due ? "Its review was due" : "Next review"} ${day(fact.reviewBy)}`,
  ].filter(Boolean).join(" · ");
  return (
    <li id={fact.status === "approved" ? `fact-${fact.key}` : undefined} tabIndex={-1} className={`fact${marked ? " marked" : ""}`}>
      <div className="fact-head">
        <h3>{fact.status === "draft" && <span className="muted">{TYPES[fact.type].title}: </span>}{nameOf(fact.key)}</h3>
        <div className="tags">{fact.audience === "internal" && <Internal />}{fact.questioned && <Tag tone="warn">Being questioned</Tag>}{due && <Tag tone="warn">Review due</Tag>}</div>
      </div>
      <p className="says">{fact.statement}</p>
      {fact.sayLine && <SayLine line={fact.sayLine} about={nameOf(fact.key)} />}
      <Details of={fact.key} value={fact.value} />
      {about && <p className="muted">{about}</p>}
      <details className="more">
        <summary>Where it comes from</summary>
        <Sources fact={fact} />
      </details>
      {children}
    </li>
  );
}

/** What a closed group holds, by name. */
const FIRST_NAMES = 3;
const namesIn = (facts: readonly Fact[]): string => `${facts.slice(0, FIRST_NAMES).map((fact) => nameOf(fact.key)).join(", ")}${facts.length > FIRST_NAMES ? " and more" : ""}`;

type Open = { kind: "edit" | "history" | "retire"; fact: Fact };
export function Facts({ onAdd, children }: { onAdd: (key?: string) => void; /** Beside the approved facts. */ children: ReactNode }) {
  const { body, done } = useBrain();
  const [params] = useSearchParams();
  const wanted = params.get("fact");
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  const search = useDeferredValue(typed).trim();
  const searchId = useId();
  const found = body.facts.filter((fact) => {
    const text = [nameOf(fact.key), TYPES[fact.type].title, fact.statement, fact.sayLine ?? "", ...detailsOf(fact.key, fact.value).map((item) => `${item.label} ${item.text}`)].join(" ").toLowerCase();
    return search.toLowerCase().split(/\s+/).every((word) => text.includes(word));
  });
  const target = body.facts.find((fact) => fact.key === wanted);
  const here = target !== undefined;
  // Groups start closed, so that the page is short. A link to a fact opens its group before the page is drawn.
  const [opened, setOpened] = useState<ReadonlySet<Fact["type"]>>(new Set(target && [target.type]));
  const [linked, setLinked] = useState(wanted);
  if (linked !== wanted) {
    setLinked(wanted);
    if (target) setOpened(new Set([...opened, target.type]));
  }
  const toggle = (type: Fact["type"]) => setOpened(new Set(opened.has(type) ? [...opened].filter((one) => one !== type) : [...opened, type]));
  useEffect(() => {
    if (!here) return;
    const card = document.getElementById(`fact-${wanted}`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "center" });
  }, [here, wanted]);
  const close = () => setOpen(null);
  // A link may ask for anything, so only a name in the right form is offered.
  const canAdd = wanted !== null && /^[a-z_]{1,30}\.[a-z0-9_]{1,60}$/.test(wanted);

  return (
    <>
      {wanted !== null && !here && (
        <LateNote title={canAdd ? `There is no approved fact called “${nameOf(wanted)}”.` : "There is no approved fact with that name."}>
          {body.canEdit ? <>{body.drafts.some((fact) => fact.key === wanted) ? "A draft of it is waiting for approval below." : <Button onClick={() => onAdd(canAdd ? wanted : undefined)}>Add it</Button>}</> : "An owner or editor can add and approve it."}{" "}
          <Link to="/m/brain">Show all facts</Link>
        </LateNote>
      )}
      {body.canEdit && <Drafts onEdit={(fact) => setOpen({ kind: "edit", fact })} />}
      <div className="columns facts-and">
      <Section title="Approved facts" note="What Groundroot counts by, answers from and writes with.">
        {body.facts.length === 0 ? <p className="muted">Nothing is approved yet. {body.canEdit ? "Approve a draft, or add a fact and tick “I approve this”." : "An owner or editor can add facts and approve them."}</p> : (
          <>
            <div className="field finder">
              <label htmlFor={searchId}>Find a fact</label>
              <input id={searchId} type="search" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
              <p role="status" className="hint">{typed ? `${plural(found.length, "fact")} found` : plural(body.facts.length, "fact")}{body.more && ". There are more than one page can hold. Export the brain to see all of them"}</p>
            </div>
            <div>{TYPE_ORDER.filter((type) => found.some((fact) => fact.type === type)).map((type) => (
              // While someone searches, every match shows. After that, the groups are as they were.
              <details key={type} className="kind" open={search !== "" || opened.has(type)}>
                <summary onClick={(event) => { event.preventDefault(); if (search === "") toggle(type); }}>
                  <span className="tile small"><Icon name={TYPE_ICONS[type]} size={16} /></span>
                  <h2>{TYPES[type].title}</h2><span>{plural(found.filter((fact) => fact.type === type).length, "fact")}</span>
                  <span className="kind-names">{namesIn(found.filter((fact) => fact.type === type))}</span>
                </summary>
                <ul className="fact-list">
                  {found.filter((fact) => fact.type === type).map((fact) => (
                    <FactCard key={fact.id} fact={fact} marked={fact.key === wanted}>
                      {body.canEdit && (
                        <div className="actions">
                          {(["edit", "history", "retire"] as const).map((kind) => {
                            const word = { edit: "Edit", history: "History", retire: "Retire" }[kind];
                            return <Button key={kind} kind="quiet" label={`${word}: ${nameOf(fact.key)}`} onClick={() => setOpen({ kind, fact })}>{word}</Button>;
                          })}
                        </div>
                      )}
                    </FactCard>
                  ))}
                </ul>
              </details>
            ))}</div>
          </>
        )}
      </Section>
      {children}
      </div>
      {open?.kind === "edit" && <EditFact from={open.fact} onClose={close} />}
      {open?.kind === "history" && <History fact={open.fact} onClose={close} />}
      {open?.kind === "retire" && (
        <Confirm title={`Retire ${nameOf(open.fact.key)}?`} yes="Retire it" busyLabel="Retiring…" danger onClose={close}
          onYes={async () => { await call("retireFact", { params: { id: open.fact.id } }); await done(`Retired: ${nameOf(open.fact.key)}.`); }}>
          <p>{open.fact.key in DEFINITIONS ? "Numbers that are counted by it stop until there is a new one." : "Answers and texts stop using it."} It stays in the history.</p>
        </Confirm>
      )}
    </>
  );
}

const FIRST_DRAFTS = 3;
function Drafts({ onEdit }: { onEdit: (fact: Fact) => void }) {
  const { body, done } = useBrain();
  const [all, setAll] = useState(false);
  const more = body.drafts.length - FIRST_DRAFTS;
  if (body.drafts.length === 0) return null;
  return (
    <Section open title="Drafts to approve" note="Nothing uses a draft until a person approves it.">
      <ul className="fact-list fact-cards">
        {body.drafts.slice(0, all ? undefined : FIRST_DRAFTS).map((draft) => {
          const now = body.facts.find((fact) => fact.key === draft.key);
          const name = nameOf(draft.key);
          return (
            <FactCard key={draft.id} fact={draft}>
              {now && <div className="now"><p className="muted">It would replace</p>{now.audience !== draft.audience && <p>{now.audience === "internal" ? "It is internal now. This draft would let drafts and answers use it." : "Drafts and answers can use it now. This draft makes it internal."}</p>}<p>{now.statement}</p>{now.sayLine && now.sayLine !== draft.sayLine && <p>Line to say: {now.sayLine}</p>}<Details of={now.key} value={now.value} /></div>}
              <Acts acts={[
                { name: "Approve", about: name, busy: "Approving…", main: true, run: async () => { await call("approveFact", { params: { id: draft.id }, body: { replaces: now?.id ?? null } }); await done(`Approved: ${name}.`); } },
                { name: "Set aside", about: name, busy: "Setting aside…", run: async () => { await call("retireFact", { params: { id: draft.id } }); await done(`Set aside: ${name}.`); } },
              ]}>
                <Button label={`Edit draft: ${name}`} onClick={() => onEdit(draft)}>Edit</Button>
              </Acts>
            </FactCard>
          );
        })}
      </ul>
      {more > 0 && <div><Button kind="quiet" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer drafts" : `Show ${plural(more, "more draft")}`}</Button></div>}
    </Section>
  );
}
