import { useNavigate } from "react-router";
import { REGIONS } from "../../core/regions.ts";
import { call } from "../api.ts";
import { LearnForm, useLearn } from "../learn.tsx";
import { Button, ErrorNote, Load, PageHead } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

const MOVE = "https://github.com/sneurgaonkar/groundroot/blob/main/docs/runbook.md#move-the-data-to-another-region";

/** Said here, because moving is easy only while nothing is in it. Without an answer there is nothing to say, and Health says more. */
function Kept() {
  const region = useLoad("health").data?.place.region;
  return region && <p className="muted">Your data is kept in this region: {REGIONS[region]}. Pages open quickest for people near there. If that's the wrong part of the world, <a href={MOVE} target="_blank" rel="noopener noreferrer">move it<span className="hidden"> (opens a new tab)</span></a> now, while it's still empty.</p>;
}

export default function Welcome() {
  const { workspace, modules, isOwner, person, sampleLoaded, refresh, say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const go = useNavigate();
  // This page is outside the menu's frame, which clears a message such as "Two-step sign-in is on." when someone moves on.
  const leave = (to = "/") => { say(""); void go(to); };
  const canLoad = isOwner && !sampleLoaded;
  const canLearn = person.role !== "reader" && !sampleLoaded && modules.some(({ name, enabled }) => name === "brain" && enabled);
  const learn = useLearn(canLearn);
  return (
    <>
      <PageHead title={`${workspace.name} is ready`} lead={canLearn ? "Start with your website. Groundroot reads it, looks at what others say about you, and drafts a knowledge base for your teams. You approve what is right." : "Your workspace is set up."} />
      <div className="stack">
        {canLearn && <Load from={learn} name="your website">{(data) => <LearnForm learn={data} submit="Build my knowledge base" onStarted={() => leave("/m/brain")} />}</Load>}
        <div className="other-ways">
          {canLoad && <p className="muted">Or look around first. Quillmere Shifts is a made-up company with 26 weeks of leads, deals, calls and campaigns. You can remove it in Settings.</p>}
          {failure && <ErrorNote failure={failure} />}
          <div className="actions">
            {canLoad && <Button busy={busy} busyLabel="Loading the sample. This can take a minute…" onClick={() => void run(async () => { await call("loadSample"); await refresh(); }).then((ok) => { if (ok) leave(); })}>Load the sample company</Button>}
            {!busy && <Button kind={canLearn ? "plain" : "main"} onClick={() => leave()}>{canLearn ? "Start empty" : "Open Groundroot"}</Button>}
          </div>
          {isOwner && !sampleLoaded && <Kept />}
        </div>
      </div>
    </>
  );
}
