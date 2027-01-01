import { type ReactNode, useDeferredValue, useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { sectionOf, SECTIONS, type SectionId } from "../../brain/sections.ts";
import { targetFor, whyNotShown } from "../../metrics/target-rules.ts";
import { call } from "../../web/api.ts";
import { day, dayOf, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, Dialog, LateNote, Load, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useLoad } from "../../web/use.ts";
import { EditFact } from "./edit.tsx";
import type { Body } from "./output.ts";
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

const without = (value: Fact["value"], name: string): Fact["value"] => value && Object.fromEntries(Object.entries(value).filter(([one]) => one !== name));

/** Says why an approved target shows on no page, and for a draft only whether any number goes with it. */
function NotShown({ fact }: { fact: Fact }) {
  const { body } = useBrain();
  const { fiscalYearStartMonth } = useSignedIn().workspace;
  const why = whyNotShown(fact, fact.status === "approved" ? body.facts : [fact], body.today, fiscalYearStartMonth);
  if (!why || (fact.status !== "approved" && why.state !== "uncounted")) return null;
  return <p className="muted">{why.say}{why.other && <> <Link to={`?fact=${encodeURIComponent(why.other)}`}>See the one that counts</Link></>}</p>;
}

function FactCard({ fact, marked, children }: { fact: Fact; marked?: boolean; children?: ReactNode }) {
  const { body } = useBrain();
  const { timeZone } = useSignedIn().workspace;
  const due = fact.status === "approved" && fact.reviewBy !== null && fact.reviewBy < body.today;
  const about = [
    fact.approvedAt && `Approved by ${fact.approvedByName ?? "someone who has left"} on ${dayOf(fact.approvedAt, timeZone)}`,
    fact.owner && `Kept by ${fact.owner.name}`, fact.reviewBy && `${due ? "Its review was due" : "Next review"} ${day(fact.reviewBy)}`,
  ].filter(Boolean).join(" · ");
  // A question is its own title, and its answer is often the line to say, word for word.
  const question = fact.type === "buyer_question" && typeof fact.value?.question === "string" ? fact.value.question : null;
  return (
    <li id={fact.status === "approved" ? `fact-${fact.key}` : undefined} tabIndex={-1} className={`fact${marked ? " marked" : ""}`}>
      <div className="fact-head">
        <h3>{fact.status === "draft" && <span className="muted">{TYPES[fact.type].title}: </span>}{question ?? nameOf(fact.key)}</h3>
        <div className="tags">{fact.audience === "internal" && <Internal />}{fact.questioned && <Tag tone="warn">Being questioned</Tag>}{due && <Tag tone="warn">Review due</Tag>}{fact.type === "target" && "problem" in targetFor(fact.key, fact.value) && <Tag tone="warn">Not counted</Tag>}</div>
      </div>
      {fact.statement !== fact.sayLine && <p className="says">{fact.statement}</p>}
      {fact.sayLine && <SayLine line={fact.sayLine} about={nameOf(fact.key)} />}
      <Details of={fact.key} value={question === null ? fact.value : without(fact.value, "question")} />
      {fact.type === "target" && <NotShown fact={fact} />}
      {about && <p className="muted">{about}</p>}
      <details className="more">
        <summary>Where it comes from</summary>
        <Sources fact={fact} />
      </details>
      {children}
    </li>
  );
}

type Open = { kind: "edit" | "history" | "retire"; fact: Fact };
const textOf = (fact: Fact): string => [nameOf(fact.key), TYPES[fact.type].title, fact.statement, fact.sayLine ?? "", ...detailsOf(fact.key, fact.value).map((item) => `${item.label} ${item.text}`)].join(" ").toLowerCase();

export const DOCUMENTS = "documents";
type Shown = SectionId | typeof DOCUMENTS;
/** Where a page starts: with what waits for someone, or else with the first part that holds something. */
const firstOf = (body: Body): Shown => SECTIONS.find(({ types }) => body.drafts.some((fact) => types.includes(fact.type)))?.id ?? SECTIONS.find(({ types }) => body.facts.some((fact) => types.includes(fact.type)))?.id ?? (body.documents.length > 0 ? DOCUMENTS : "overview");

export function Facts({ onAdd, children }: { onAdd: (key?: string) => void; /** The documents, a part of their own. */ children: ReactNode }) {
  const { body, done } = useBrain();
  const [params] = useSearchParams();
  const wanted = params.get("fact");
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  // Kept from the start, so that approving the last draft of a part doesn't send someone to another one.
  const [first] = useState(() => firstOf(body));
  const search = useDeferredValue(typed).trim().toLowerCase();
  const searchId = useId();
  const words = search.split(/\s+/);
  const found = body.facts.filter((fact) => { const text = textOf(fact); return words.every((word) => text.includes(word)); });
  const target = body.facts.find((fact) => fact.key === wanted), waiting = body.drafts.find((fact) => fact.key === wanted);
  const here = target !== undefined;
  const asked = params.get("section");
  const known = asked === DOCUMENTS || SECTIONS.some(({ id }) => id === asked) ? (asked as Shown) : null;
  const linked = target ?? waiting;
  const shown: Shown = known ?? (linked ? sectionOf(linked.type) : first);
  const section = SECTIONS.find(({ id }) => id === shown);
  useEffect(() => {
    if (!here) return;
    const card = document.getElementById(`fact-${wanted}`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "center" });
  }, [here, wanted]);
  const close = () => setOpen(null);
  // A link may ask for anything, so only a name in the right form is offered.
  const canAdd = wanted !== null && /^[a-z_]{1,30}\.[a-z0-9_]{1,60}$/.test(wanted);
  const edit = (fact: Fact) => setOpen({ kind: "edit", fact });
  // A reader sees only what there is. Someone who edits also sees what is still missing.
  const parts = SECTIONS.filter(({ id, types }) => body.canEdit || id === shown || body.facts.some((fact) => types.includes(fact.type)));

  return (
    <>
      {wanted !== null && !here && (
        <LateNote title={canAdd ? `There is no approved fact called “${nameOf(wanted)}”.` : "There is no approved fact with that name."}>
          {body.canEdit ? <>{waiting ? "A draft of it is waiting for approval below." : <Button onClick={() => onAdd(canAdd ? wanted : undefined)}>Add it</Button>}</> : "An owner or editor can add and approve it."}{" "}
          <Link to="/m/brain">Show all facts</Link>
        </LateNote>
      )}
      <div className="field finder brain-find">
        <label htmlFor={searchId}>Find a fact</label>
        <input id={searchId} type="search" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        <p role="status" className="hint">{search !== "" && `${plural(found.length, "fact")} found`}{body.more && " There are more facts than one page can hold. Export the brain to see all of them."}</p>
      </div>
      {search !== "" ? <><h2 className="hidden">Facts with these words</h2><Approved facts={found} marked={wanted} onOpen={setOpen} /></> : (
        <>
          <div className="periods"><nav aria-label="Parts of the Brain"><ul>
            {parts.map(({ id, title, types }) => {
              const facts = body.facts.filter((fact) => types.includes(fact.type)).length, drafts = body.drafts.filter((fact) => types.includes(fact.type)).length;
              return (
                <li key={id}><Link to={`?section=${id}`} aria-current={shown === id ? "true" : undefined}>
                  {title}{facts > 0 && <span className="muted"> {facts}</span>}{drafts > 0 && <span className="waiting"> {drafts} new</span>}
                </Link></li>
              );
            })}
            {(body.canEdit || body.documents.length > 0) && <li><Link to={`?section=${DOCUMENTS}`} aria-current={shown === DOCUMENTS ? "true" : undefined}>Documents{body.documents.length > 0 && <span className="muted"> {body.documents.length}</span>}</Link></li>}
          </ul></nav></div>
          {section === undefined ? children : (
            <Part key={section.id} section={section} wanted={wanted} onAdd={onAdd} onEdit={edit} onOpen={setOpen} />
          )}
        </>
      )}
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

function Part({ section, wanted, onAdd, onEdit, onOpen }: { section: (typeof SECTIONS)[number]; wanted: string | null; onAdd: (key?: string) => void; onEdit: (fact: Fact) => void; onOpen: (open: Open) => void }) {
  const { body } = useBrain();
  const mine = (fact: Fact) => section.types.includes(fact.type);
  const approved = body.facts.filter(mine), drafts = body.drafts.filter(mine);
  return (
    <>
      <div className="part-head">
        <div><h2>{section.title}</h2><p className="muted">{section.note}</p></div>
        {section.page && approved.length > 0 && <Link to={`/m/brain/${section.page.name}`}>Open the {section.page.title.toLowerCase()}</Link>}
      </div>
      {drafts.length > 0 && <Drafts drafts={drafts} onEdit={onEdit} />}
      {approved.length > 0 ? <Approved facts={approved} marked={wanted} onOpen={onOpen} titled={drafts.length > 0} /> : drafts.length === 0 && (
        <div className="part-none"><p className="muted">{body.canEdit ? "Nothing here yet." : "Nothing is approved here yet."}</p>{body.canEdit && <Button label={`Add a fact to ${section.title}`} onClick={() => onAdd(`${section.types[0]}.`)}>Add a fact here</Button>}</div>
      )}
    </>
  );
}

/** One list for each kind of fact. The names of the kinds show when there is more than one. */
function Approved({ facts, marked, titled, onOpen }: { facts: readonly Fact[]; marked: string | null; titled?: boolean; onOpen: (open: Open) => void }) {
  const { body } = useBrain();
  const types = TYPE_ORDER.filter((type) => facts.some((fact) => fact.type === type));
  return (
    <>
      {titled && <h3 className="part-title">Approved</h3>}
      {types.map((type) => (
        <div key={type} className="kind">
          {types.length > 1 && <h3 className="kind-title"><Icon name={TYPE_ICONS[type]} size={16} />{TYPES[type].title}</h3>}
          <ul className="fact-list">
            {facts.filter((fact) => fact.type === type).map((fact) => (
              <FactCard key={fact.id} fact={fact} marked={fact.key === marked}>
                {body.canEdit && (
                  <div className="actions">
                    {(["edit", "history", "retire"] as const).map((kind) => {
                      const word = { edit: "Edit", history: "History", retire: "Retire" }[kind];
                      return <Button key={kind} kind="quiet" label={`${word}: ${nameOf(fact.key)}`} onClick={() => onOpen({ kind, fact })}>{word}</Button>;
                    })}
                  </div>
                )}
              </FactCard>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

const MOST_AT_ONCE = 100;
const fromOthers = (fact: Fact): boolean => fact.sources.some((source) => source.kind === "web");
function Drafts({ drafts, onEdit }: { drafts: Fact[]; onEdit: (fact: Fact) => void }) {
  const { body, done } = useBrain();
  const { isOwner } = useSignedIn();
  const [asking, setAsking] = useState(false);
  // What other websites say needs a closer look, and only an owner says that a feature is live without being its keeper.
  const together = drafts.filter((fact) => !fromOthers(fact) && (isOwner || fact.type !== "feature")).slice(0, MOST_AT_ONCE);
  const others = drafts.filter(fromOthers).length, nowOf = (draft: Fact) => body.facts.find((fact) => fact.key === draft.key);
  const replaced = together.filter((draft) => nowOf(draft)).length;
  return (
    <section aria-label="Drafts to approve" className="drafts">
      <div className="part-head">
        <div><h3>{plural(drafts.length, "draft")} to approve</h3><p className="muted">Nothing uses a draft until a person approves it.{others > 0 && together.length > 1 && ` ${others === 1 ? "One comes" : `${others} come`} from other websites and ${others === 1 ? "needs" : "need"} a look of ${others === 1 ? "its" : "their"} own.`}</p></div>
        {together.length > 1 && <Button onClick={() => setAsking(true)}>Approve {together.length === drafts.length ? `all ${together.length}` : `${together.length} together`}</Button>}
      </div>
      <ul className="fact-list fact-cards">
        {drafts.map((draft) => {
          const now = nowOf(draft), name = nameOf(draft.key);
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
      {asking && (
        <Confirm title={`Approve ${plural(together.length, "draft")}?`} yes="Approve them" busyLabel="Approving…" onClose={() => setAsking(false)}
          onYes={async () => {
            const { approved } = await call("approveFacts", { body: { facts: together.map((draft) => ({ id: draft.id, replaces: nowOf(draft)?.id ?? null })) } });
            await done(`Approved ${plural(approved, "fact")}.`);
          }}>
          <p>Answers and texts use them from now on, with your name as the one who approved them.{replaced > 0 && ` ${replaced === 1 ? "One replaces" : `${replaced} replace`} a fact that is in use.`} You can edit or retire each one later.</p>
        </Confirm>
      )}
    </section>
  );
}
