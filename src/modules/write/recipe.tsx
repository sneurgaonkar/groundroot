// An owner's own wording of a recipe. It is the same text file, as a form.
import { useNavigate } from "react-router";
import { FACT_KINDS, GROUPS, MOST_QUESTIONS, QUOTE_TOPICS, type Recipe, recipeSchema } from "../../recipes/format.ts";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { words } from "../../web/format.ts";
import { Dialog } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { TYPES } from "../brain/words.ts";
import { type RecipeShown, useWrite } from "./shared.tsx";

const BLANK: Recipe = {
  title: "", group: "Posts and pages", about: "", facts: ["company", "product", "ideal_customer", "persona", "positioning", "proof"], quotes: ["praise", "reason to buy"], numbers: [], also: [],
  ask: [{ name: "What is it about?", hint: "One sentence." }], sections: [{ name: "", hint: "" }], words: { from: 100, to: 250 }, email: false, check: ["Every number and name is right."], write: "",
};
type Pair = { name: string; hint: string };
const asLines = (pairs: readonly Pair[]) => pairs.filter((pair) => pair.name).map(({ name, hint }) => (hint ? `${name} | ${hint}` : name)).join("\n");
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const pairs = (text: string): Pair[] => lines(text).map((line) => { const at = line.indexOf("|"); return at < 0 ? { name: line, hint: "" } : { name: line.slice(0, at).trim(), hint: line.slice(at + 1).trim() }; });
const shortName = (title: string) => `own-${title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(0, 60).replace(/-$/, "");

/** `view` is null for a new one. */
export function EditRecipe({ view, onClose }: { view: RecipeShown | null; onClose: () => void }) {
  const { reread } = useWrite();
  const { say } = useSignedIn();
  const navigate = useNavigate();
  const from = view?.recipe ?? BLANK;
  const save = async (read: (name: string) => string, form: HTMLFormElement) => {
    const all = new FormData(form);
    const recipe = recipeSchema.safeParse({
      ...from, title: read("title"), group: read("group"), about: read("about"), write: read("write"),
      facts: all.getAll("facts"), quotes: all.getAll("quotes"), email: read("email") === "yes",
      also: [...from.also.filter((item) => item !== "campaign"), ...(read("campaign") === "yes" ? ["campaign"] : [])],
      ask: pairs(read("ask")), sections: pairs(read("sections")), check: lines(read("check")),
      words: { from: Number(read("from")), to: Number(read("to")) },
    });
    if (!recipe.success) {
      const fields: Record<string, string> = {};
      // The parts of a list share one field, and the two ends of the length have their own.
      for (const { path, message } of recipe.error.issues) fields[path[0] === "words" ? String(path[1] ?? "to") : String(path[0])] ??= message;
      throw checkFields(fields);
    }
    const name = view?.name ?? shortName(recipe.data.title);
    if (name === "own" || name === "own-") throw checkFields({ title: "Use a title with at least one letter." });
    await call("saveRecipe", { params: { name }, body: { recipe: recipe.data, add: view === null } });
    await reread();
    say(`Saved the recipe: ${recipe.data.title}.`);
    onClose();
    if (view === null) void navigate(`/m/write?recipe=${name}`);
  };
  return (
    <Dialog title={view ? `Change ${from.title}` : "Add your own recipe"} onClose={onClose}>
      <div className="wide">
        <Form submit="Save" busyLabel="Saving…" onSubmit={save} onCancel={onClose}>
          <Field name="title" label="Title" defaultValue={from.title} maxLength={60} autoComplete="off" />
          <Field name="about" label="What it is for, in one line" defaultValue={from.about} maxLength={140} autoComplete="off" />
          <SelectField name="group" label="Where it stands in the list" value={from.group} options={GROUPS.map((group) => ({ value: group, label: group }))} />
          <TextAreaField name="write" label="How to write it" rows={9} defaultValue={from.write} maxLength={6000} hint="Plain words, as you would brief a writer: who reads it, what matters, what to avoid." />
          <TextAreaField name="sections" label="Parts of the draft" rows={5} defaultValue={asLines(from.sections)} hint='One on each line, in order. After a "|" you can say what goes there: Opening | Name their problem.' />
          <TextAreaField name="ask" label="Questions to ask first" rows={3} defaultValue={asLines(from.ask)} hint={`One on each line, ${MOST_QUESTIONS} at most. A hint can follow after a "|".`} />
          <TextAreaField name="check" label="What to check before using it" rows={3} defaultValue={from.check.join("\n")} hint="One on each line." />
          <div className="two">
            <Field name="from" label="Words, at least" inputMode="numeric" defaultValue={from.words.from} autoComplete="off" />
            <Field name="to" label="Words, at most" inputMode="numeric" defaultValue={from.words.to} autoComplete="off" />
          </div>
          <details className="more">
            <summary>What it may read</summary>
            <div className="stack">
              <Checks name="facts" title="Approved facts" chosen={from.facts} items={FACT_KINDS.map((value) => ({ value, label: TYPES[value].title }))} />
              <Checks name="quotes" title="Quotes marked safe to use" chosen={from.quotes} items={QUOTE_TOPICS.map((value) => ({ value, label: words(value) }))} />
              <CheckField name="campaign" label="Ask which campaign it is for" checked={from.also.includes("campaign")} />
              <CheckField name="email" label="It's an email" checked={from.email} hint="Adds the reminder about your postal address and the way to opt out." />
            </div>
          </details>
        </Form>
      </div>
    </Dialog>
  );
}

const Checks = ({ name, title, chosen, items }: { name: string; title: string; chosen: readonly string[]; items: { value: string; label: string }[] }) => (
  <fieldset className="field">
    <legend>{title}</legend>
    <div className="checks">{items.map((item) => <label key={item.value} className="check"><input type="checkbox" name={name} value={item.value} defaultChecked={chosen.includes(item.value)} />{item.label}</label>)}</div>
  </fieldset>
);
