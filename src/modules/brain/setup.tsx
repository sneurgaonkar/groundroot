// The first look at an empty Brain, and how far the reading is.
import type { ReactNode } from "react";
import { plural } from "../../web/format.ts";
import { type Learn, LearnForm, Parts, type Run } from "../../web/learn.tsx";
import { LateNote, Load, Section } from "../../web/parts.tsx";
import type { Loaded } from "../../web/use.ts";

export function Setup({ learn, children }: { learn: Loaded<Learn>; /** Other ways to start. */ children: ReactNode }) {
  return (
    <Section title="Build your knowledge base" note="Give your website. Groundroot reads it, looks at what others say, and drafts facts for each team. You approve what is right.">
      <Load from={learn} name="your website">{(data) => <LearnForm learn={data} submit="Build my knowledge base" onStarted={learn.reload} />}</Load>
      <div className="other-ways"><p className="muted">Or start by hand.</p><div className="actions">{children}</div></div>
    </Section>
  );
}

const DAY = 86_400_000;
export function SetupState({ run }: { run: Run }) {
  const drafts = run.found.reduce((sum, one) => sum + one.drafts, 0);
  if (run.state === "running") {
    return (
      <Section title="Building your knowledge base" note="This takes a few minutes. You can leave this page, and it goes on.">
        <Parts run={run} />
        <p role="status">{drafts > 0 ? `${plural(drafts, "draft")} so far.` : "No drafts yet."}</p>
      </Section>
    );
  }
  // Yesterday's reading is no news any more.
  if (Date.now() - Date.parse(run.finishedAt ?? run.startedAt) > DAY) return null;
  return (
    <div className="read-before">
      {run.problem && <LateNote title={run.problem.what}>{run.problem.next}</LateNote>}
      <details className="more" open={run.state === "failed" || run.parts.some((part) => part.state === "skipped")}>
        <summary>{drafts > 0 ? `Groundroot read your sources and added ${plural(drafts, "draft")}` : "Groundroot read your sources and found nothing new"}</summary>
        <Parts run={run} />
        {run.dropped > 0 && <p className="muted">{plural(run.dropped, "suggestion")} {run.dropped === 1 ? "was" : "were"} left out, because the page doesn't say {run.dropped === 1 ? "it" : "them"} word for word.</p>}
      </details>
    </div>
  );
}
