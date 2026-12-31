// The few questions before a draft. Every one may stay empty.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { type ApiFailure, call } from "../../web/api.ts";
import { plural, words } from "../../web/format.ts";
import { Button, Confirm, ErrorNote, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { asFailure } from "../../web/use.ts";
import { TYPES } from "../brain/words.ts";
import { EditRecipe } from "./recipe.tsx";
import { type RecipeShown, useWrite } from "./shared.tsx";

const SLOW_MS = 25_000;
type How = "ai" | "hand";

export function Start({ view: { name, origin, recipe }, answer, topic }: { view: RecipeShown; answer: string | null; topic: string | null }) {
  const { body, setBody, reread } = useWrite();
  const { isOwner, say } = useSignedIn();
  const navigate = useNavigate();
  const [answers, setAnswers] = useState<string[]>(() => recipe.ask.map(() => ""));
  const [campaign, setCampaign] = useState("");
  const [company, setCompany] = useState("");
  const [voice, setVoice] = useState("");
  const [busy, setBusy] = useState<How | null>(null);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [open, setOpen] = useState<"edit" | "reset" | null>(null);
  const problem = useRef<HTMLDivElement>(null);
  // Asking for the same again after a lost connection opens the draft that was made, instead of making a second one.
  const asked = useRef({ for: "", id: "" });
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => { if (failure) (problem.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? problem.current?.querySelector<HTMLElement>("[role=alert]"))?.focus(); }, [failure]);
  useEffect(() => {
    if (busy !== "ai") return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [busy]);

  async function start(how: How) {
    if (busy) return;
    const input = { recipe: name, how, answers, campaign: campaign || null, company: company.trim() || null, answer, topic, voice: voice || null };
    const key = JSON.stringify(input);
    if (asked.current.for !== key) asked.current = { for: key, id: crypto.randomUUID() };
    setBusy(how);
    setFailure(null);
    try {
      const draft = await call("createDraft", { body: { id: asked.current.id, ...input } });
      void reread();
      if (here.current) void navigate(`/m/write?draft=${draft.id}`);
      else say(`Your draft is ready in Write: ${draft.title}.`);
    } catch (error) {
      const why = asFailure(error);
      if (why.code === "ai_off" || why.code === "ai_limit") setBody({ ...body, ai: why.code === "ai_off" ? "off" : "limit" });
      setFailure(why);
      setBusy(null);
    }
  }

  const withAi = body.ai === "on";
  const usesCampaign = recipe.also.includes("campaign") && body.campaigns.length > 0;
  const reads = [
    `Approved facts: ${recipe.facts.map((type) => TYPES[type].title.toLowerCase()).join(", ")}`,
    ...(recipe.quotes.length > 0 ? [`Customer quotes that someone marked safe to use, about: ${recipe.quotes.join(", ")}`] : []),
    ...(recipe.numbers.length > 0 ? [`Your numbers: ${recipe.numbers.map(({ metric, period }) => `${words(metric).toLowerCase()} (${words(period).toLowerCase()})`).join(", ")}`] : []),
    ...(recipe.also.includes("changes") ? ["The changes you logged in the last 30 days"] : []),
  ];
  const field = (key: string) => {
    const error = failure?.fields[key];
    return { error, shown: error && <p id={`${key}-error`} className="field-error">{error}</p>, invalid: error ? (true as const) : undefined };
  };
  const asks = recipe.ask.length > 0 || usesCampaign;
  return (
    <div className="write-start" ref={problem}>
      <p className="lead">{recipe.about}</p>
      {answer && <p className="fixed">Your answer from Ask goes in as material: its approved facts, and the quotes marked safe to use.</p>}
      {topic && <p className="fixed">The title and the brief of your topic go in as material.</p>}
      <div className="columns">
      <Section title={asks ? "Before you start" : "Ready to write"} note={asks ? "Leave out what you don't know. A few words are enough." : undefined}>
      <form className="stack" noValidate onSubmit={(event) => { event.preventDefault(); void start(withAi ? "ai" : "hand"); }}>
        {recipe.ask.map((question, i) => {
          const { shown, invalid } = field(`answers.${i}`);
          return (
            <div key={question.name} className="field">
              <label htmlFor={`answer-${i}`}>{question.name}</label>
              <textarea id={`answer-${i}`} rows={2} maxLength={600} value={answers[i]} aria-invalid={invalid} aria-describedby={`answer-${i}-hint${invalid ? ` answers.${i}-error` : ""}`} onChange={(event) => setAnswers(answers.map((old, at) => (at === i ? event.target.value : old)))} />
              {question.hint && <p id={`answer-${i}-hint`} className="hint">{question.hint}</p>}
              {shown}
            </div>
          );
        })}
        {recipe.also.includes("company") && (
          <div className="field">
            <label htmlFor="company">Which company is it for?</label>
            <input id="company" type="text" maxLength={120} autoComplete="off" value={company} aria-describedby="company-hint" aria-invalid={field("company").invalid} onChange={(event) => setCompany(event.target.value)} />
            <p id="company-hint" className="hint">Type its name as in your CRM, and the date of your last call comes along.</p>
            {field("company").shown}
          </div>
        )}
        {usesCampaign && (
          <div className="field">
            <label htmlFor="campaign">Which campaign is it for?</label>
            <select id="campaign" value={campaign} onChange={(event) => setCampaign(event.target.value)}>
              <option value="">None</option>
              {body.campaigns.map((item) => <option key={item.id} value={item.id}>{item.name}{item.ended ? " (ended)" : ""}</option>)}
            </select>
          </div>
        )}
        {body.voices.length > 0 && (
          <div className="field">
            <label htmlFor="voice">Whose voice is it in?</label>
            <select id="voice" value={voice} aria-describedby="voice-hint" onChange={(event) => setVoice(event.target.value)}>
              <option value="">The company's</option>
              {body.voices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <p id="voice-hint" className="hint">People who approved their own profile. A story in the draft has to be one of theirs.</p>
          </div>
        )}
        {failure && <ErrorNote failure={failure} />}
        {!withAi && <p className="muted">{body.ai === "off" ? "The AI is switched off here" : "This month's AI limit is used up"}, so you get the outline to write from by hand.</p>}
        <div className="actions">
          {withAi && <Button type="submit" kind="main" busy={busy === "ai"} busyLabel="Writing…">Write a draft</Button>}
          <Button type={withAi ? "button" : "submit"} kind={withAi ? "plain" : "main"} busy={busy === "hand"} busyLabel="Opening…" onClick={withAi ? () => void start("hand") : undefined}>{withAi ? "Just give me the outline" : "Open the outline"}</Button>
        </div>
        <p role="status" className={busy === "ai" ? "muted" : "hidden"}>{busy === "ai" ? (slow ? "Still writing. The first version had weak spots, or the AI is slow today. Please keep this page open." : "Writing it and checking each claim. This can take a minute. Please keep this page open.") : ""}</p>
      </form>
      </Section>
      <Section title="What this recipe does" note="A recipe can only read, think and draft.">
        <div className="stack">
          <div><h3>It reads</h3><ul className="plain-list">{reads.map((item) => <li key={item}>{item}</li>)}</ul></div>
          <div><h3>It writes</h3><ul className="plain-list">{recipe.sections.map((part) => <li key={part.name}>{part.name}</li>)}</ul><p className="muted">About {recipe.words.from} to {plural(recipe.words.to, "word")}.</p></div>
          {isOwner && (
            <div className="actions">
              <Button kind="quiet" onClick={() => setOpen("edit")}>Change this recipe</Button>
              {origin !== "ours" && <Button kind="quiet" onClick={() => setOpen("reset")}>{origin === "own" ? "Delete this recipe" : "Go back to the original"}</Button>}
            </div>
          )}
        </div>
      </Section>
      </div>
      {open === "edit" && <EditRecipe view={{ name, origin, recipe }} onClose={() => setOpen(null)} />}
      {open === "reset" && (
        <Confirm title={origin === "own" ? "Delete this recipe?" : "Go back to the original?"} yes={origin === "own" ? "Delete it" : "Go back"} busyLabel={origin === "own" ? "Deleting…" : "Going back…"} danger onClose={() => setOpen(null)}
          onYes={async () => { await call("resetRecipe", { params: { name } }); await reread(); say(origin === "own" ? "The recipe is deleted." : "The original recipe is back."); if (origin === "own") void navigate("/m/write"); }}>
          <p>{origin === "own" ? "Your team can't start new drafts with it. Drafts you already have stay." : "Your own wording of this recipe is lost. Drafts you already have stay."}</p>
        </Confirm>
      )}
    </div>
  );
}
