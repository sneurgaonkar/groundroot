// Pick a recipe, answer a few questions, edit the draft. The address says which
// of the three is open, so Back works and a draft can be linked to.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { GROUPS } from "../../recipes/format.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { when } from "../../web/format.ts";
import { Icon, type IconName } from "../../web/icons.tsx";
import { Button, Empty, focusTitle, LateNote, type Row, Rows, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { DraftPage } from "./draft.tsx";
import { LibraryPage } from "./library.tsx";
import { LinksPage } from "./links.tsx";
import { type Body, type Library, type LinksBody, main, type Topics, type VoiceBody } from "./output.ts";
import { EditRecipe } from "./recipe.tsx";
import { type Shared, useWrite, WriteContext } from "./shared.tsx";
import { Start } from "./start.tsx";
import { TopicsPage } from "./topics.tsx";
import { VoicePage } from "./voice.tsx";

const FIRST_DRAFTS = 3;
const GROUP_ICONS: Record<(typeof GROUPS)[number], IconName> = { Selling: "accounts", Email: "follow-ups", "Posts and pages": "page", "Launches and events": "campaigns", "Customer proof": "quote" };

export default function Screen({ body }: ScreenProps<Body | Library | LinksBody | Topics | VoiceBody>) {
  if (!("page" in body)) return <Drafting body={body} />;
  switch (body.page) {
    case "library": return <LibraryPage body={body} />;
    case "links": return <LinksPage body={body} />;
    case "topics": return <TopicsPage body={body} />;
    case "voice": return <VoicePage body={body} />;
  }
}

function Drafting({ body: first }: { body: Body }) {
  const [params] = useSearchParams();
  const [body, setBody] = useState(first);
  const [old, setOld] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const draft = params.get("draft"), name = params.get("recipe");
  const recipe = body.recipes.find((item) => item.name === name);

  /** What was done is saved by now, so a failure here only means that the lists are out of date. */
  const reread = useCallback(async () => {
    try {
      setBody(main.parse((await call("module", { params: { name: "write" } })).body));
      setOld(false);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      setOld(true);
    }
  }, []);
  const shared = useMemo((): Shared => ({ body, setBody, reread }), [body, reread]);

  const view = draft ?? recipe?.name ?? "";
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return; // The first view, where the browser starts at the top by itself.
    shown.current = view;
    window.scrollTo(0, 0);
    if (heading.current) heading.current.focus();
    else focusTitle();
  }, [view]);

  const title = draft ? "Draft" : recipe?.recipe.title;
  return (
    <WriteContext value={shared}>
      {old && <LateNote title="This may be out of date.">Your change is saved, but we couldn't get the newest lists. <Button onClick={() => void reread()}>Try again</Button></LateNote>}
      {title && (
        <div className="write-head">
          <p><Link className="back" to="/m/write"><Icon name="back" size={16} />Back to {body.canEdit ? "recipes and drafts" : "all drafts"}</Link></p>
          <h2 ref={heading} tabIndex={-1}>{title}</h2>
        </div>
      )}
      {draft ? <DraftPage key={draft} id={draft} /> : recipe ? <Start key={recipe.name} view={recipe} answer={params.get("answer")} topic={params.get("topic")} /> : <Pick answer={params.get("answer")} topic={params.get("topic")} missing={name !== null} />}
    </WriteContext>
  );
}

function Pick({ answer, topic, missing }: { answer: string | null; topic: string | null; missing: boolean }) {
  const { body } = useWrite();
  const { isOwner } = useSignedIn();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  if (!body.canEdit) {
    return body.drafts.length === 0
      ? <Empty icon="write" title="No drafts to read yet">When an owner or editor marks a draft ready, you'll find it here.</Empty>
      : <Drafts />;
  }
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = body.recipes.filter(({ recipe }) => words.every((word) => `${recipe.title} ${recipe.about} ${recipe.group}`.toLowerCase().includes(word)));
  return (
    <>
      {missing && <LateNote title="That recipe isn't here any more.">An owner may have deleted it. Pick another one below.</LateNote>}
      {body.ai !== "on" && (
        <LateNote title={body.ai === "off" ? "The AI is switched off here." : "This month's AI limit is used up."}>
          You can still write. Each recipe gives you an outline, with your approved facts and cleared quotes beside it.
        </LateNote>
      )}
      {answer && <p className="fixed page-note"><span>Your answer from Ask goes in as material. Pick what to write from it.</span> <Link to="/m/write">Leave it out</Link></p>}
      {topic && <p className="fixed page-note"><span>Pick what to write for your topic. Its title and brief go in as material.</span> <Link to="/m/write/topics">Back to topics</Link></p>}
      {body.drafts.length > 0 && !answer && !topic && <Drafts />}
      <Section open title="Start a draft" note="Pick a recipe. It says what to read and what to write. It can't send, spend or change anything." aside={
        <div className="searcher">
          <label htmlFor="recipe-search" className="hidden">Find a recipe</label>
          <Icon name="search" size={16} />
          <input id="recipe-search" type="search" placeholder="Find a recipe" value={search} autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
        </div>
      }>
        <p role="status" className={found.length === 0 ? "muted" : "hidden"}>{found.length === 0 ? "No recipe matches. Try another word, such as email." : `${found.length} recipes`}</p>
        {GROUPS.map((group) => ({ group, items: found.filter(({ recipe }) => recipe.group === group) })).filter(({ items }) => items.length > 0).map(({ group, items }) => (
          <div key={group} className="recipes">
            <h3>{group}</h3>
            <ul>
              {items.map(({ name, origin, recipe }) => (
                <li key={name} className="recipe-card">
                  <span className="tile small"><Icon name={GROUP_ICONS[group]} size={16} /></span>
                  <Link to={`/m/write?${new URLSearchParams({ recipe: name, ...(answer && { answer }), ...(topic && { topic }) })}`}>{recipe.title}</Link>
                  <span className="muted">{recipe.about}{origin !== "ours" && ` (${origin === "own" ? "yours" : "in your words"})`}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {isOwner && <div className="actions"><Button onClick={() => setAdding(true)}><Icon name="add" size={16} />Add your own recipe</Button></div>}
      </Section>
      {adding && <EditRecipe view={null} onClose={() => setAdding(false)} />}
    </>
  );
}

function Drafts() {
  const { body } = useWrite();
  const { workspace } = useSignedIn();
  const rows = body.drafts.map(({ id, title, recipe, status, by, savedAt }): Row => ({
    id, icon: "page", title: <Link to={`/m/write?draft=${id}`}>{title}</Link>,
    detail: `${recipe}. Saved ${when(savedAt, workspace.timeZone)}${by ? ` by ${by}` : ""}`,
    aside: body.canEdit && status === "approved" && <Tag tone="good">Readers can see it</Tag>,
  }));
  return (
    <Section title="Drafts" note={body.canEdit ? "Shared by owners and editors. Readers see the ones you mark ready." : "Marked ready by an owner or editor."}>
      <Rows items={body.canEdit ? rows.slice(0, FIRST_DRAFTS) : rows} empty="" />
      {body.canEdit && rows.length > FIRST_DRAFTS && (
        <details className="more">
          <summary>Older drafts ({rows.length - FIRST_DRAFTS})</summary>
          <Rows items={rows.slice(FIRST_DRAFTS)} empty="" />
        </details>
      )}
    </Section>
  );
}
