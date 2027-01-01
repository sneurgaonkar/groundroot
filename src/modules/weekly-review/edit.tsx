// Changing a draft: its wording, its reasons, its findings.
import { call } from "../../web/api.ts";
import { Form, TextAreaField } from "../../web/form.tsx";
import { Confirm, Dialog, ErrorNote } from "../../web/parts.tsx";
import { useAction } from "../../web/use.ts";
import type { Reason } from "./finding.tsx";
import type { Body } from "./output.ts";

export type Review = NonNullable<Body["review"]>;
type Work = NonNullable<Review["work"]>;
type Editable = Work["summary"];
type Done = (message: string) => Promise<void>;

/** Longest first, or "{2}" could be taken for a part of a longer one. */
export const toStored = (text: string, { tokens }: Pick<Editable, "tokens">): string =>
  [...tokens].sort((a, b) => b.token.length - a.token.length).reduce((result, { token, id }) => result.replaceAll(token, `{{${id}}}`), text);

/** `finding` is null for the summary. */
export function EditWords({ review, work, finding, onClose, done }: { review: Review; work: Work; finding: Review["findings"][number] | null; onClose: () => void; done: Done }) {
  const parts = finding ? work.findings[finding.id]! : { text: work.summary, next: null };
  return (
    <Dialog title={finding ? `Edit "${finding.title}"` : "Edit the summary"} onClose={onClose}>
      <div className="wide">
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
          await call("editReview", { params: { id: review.id }, body: { rev: work.rev, finding: finding?.id ?? null, text: toStored(read("text"), parts.text), next: parts.next && toStored(read("next"), parts.next) } });
          // The window closes last: an approval right after this has to name the new version.
          await done("Your wording is saved.");
          onClose();
        }}>
          <p>A part in curly brackets, such as <code>{parts.text.tokens[0]?.token ?? "{21}"}</code>, is filled in from your data. Move it or leave it out, but don't change it. That way no number in a review can be mistyped.</p>
          <TextAreaField name="text" label={finding ? "What happened" : "Summary"} rows={5} defaultValue={parts.text.text} />
          {parts.next && <TextAreaField name="next" label="What to decide or check" rows={3} defaultValue={parts.next.text} />}
          {parts.text.tokens.length > 0 && (
            <details className="more">
              <summary>What you can use here</summary>
              <dl className="facts">{parts.text.tokens.map(({ token, label }) => <div key={token}><dt><code>{token}</code></dt><dd>{label}</dd></div>)}</dl>
            </details>
          )}
        </Form>
      </div>
    </Dialog>
  );
}

export function RemoveFinding({ review, work, finding, onClose, done }: { review: Review; work: Work; finding: Review["findings"][number]; onClose: () => void; done: Done }) {
  return (
    <Confirm title={`Take out "${finding.title}"?`} yes="Take it out" busyLabel="Taking it out…" danger onClose={onClose} onYes={async () => {
      await call("removeFinding", { params: { id: review.id, finding: finding.id }, body: { rev: work.rev } });
      await done("That finding is out of this review.");
    }}>
      <p>Nobody will see it in this review. Your numbers stay as they are. To get it back, make the review again.</p>
    </Confirm>
  );
}

export function Judge({ review, work, reason, done }: { review: Review; work: Work; reason: Reason; done: Done }) {
  const { busy, failure, run } = useAction();
  const mark = (verdict: "right" | "wrong") => void run(async () => {
    const next = reason.verdict === verdict ? null : verdict;
    await call("judgeReason", { params: { id: review.id, reason: reason.id }, body: { rev: work.rev, verdict: next } });
    await done(next ? `Marked as ${next}.` : "The mark is gone.");
  });
  return (
    <div className="judge" role="group" aria-label={`Is this right? ${reason.text}`}>
      {(["right", "wrong"] as const).map((verdict) => (
        <button key={verdict} type="button" className="button quiet" aria-pressed={reason.verdict === verdict} aria-disabled={busy || undefined} onClick={busy ? undefined : () => mark(verdict)}>
          {reason.verdict === verdict ? `Marked ${verdict}` : verdict === "right" ? "That's right" : "That's wrong"}
        </button>
      ))}
      {reason.verdict === "wrong" && <span className="muted">Others won't see this reason.</span>}
      {failure && <ErrorNote failure={failure} />}
    </div>
  );
}
