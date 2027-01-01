import { useNavigate } from "react-router";
import { call } from "../api.ts";
import { LearnForm, useLearn } from "../learn.tsx";
import { Button, ErrorNote, Load, PageHead } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction } from "../use.ts";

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
        </div>
      </div>
    </>
  );
}
