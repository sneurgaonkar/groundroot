import { useNavigate } from "react-router";
import { call } from "../api.ts";
import { Button, ErrorNote, PageHead } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction } from "../use.ts";

export default function Welcome() {
  const { workspace, isOwner, sampleLoaded, refresh } = useSignedIn();
  const { busy, failure, run } = useAction();
  const go = useNavigate();
  const canLoad = isOwner && !sampleLoaded;
  return (
    <>
      <PageHead title={`${workspace.name} is ready`} lead={canLoad ? "Your workspace is empty. Do you want to look around with a sample company first?" : "Your workspace is set up."} />
      <div className="stack">
        {canLoad && (
          <p>Quillmere Shifts is a made-up company with 26 weeks of leads, deals, calls and campaigns. Everything from it is labeled "Sample data", and you can remove it in Settings whenever you like.</p>
        )}
        {failure && <ErrorNote failure={failure} />}
        <div className="actions">
          {canLoad && (
            <Button kind="main" busy={busy} busyLabel="Loading the sample. This can take a minute…" onClick={() => void run(async () => { await call("loadSample"); await refresh(); }).then((ok) => { if (ok) void go("/"); })}>Load the sample company</Button>
          )}
          {!busy && <Button kind={canLoad ? "plain" : "main"} onClick={() => void go("/")}>{canLoad ? "Start empty" : "Open Groundroot"}</Button>}
        </div>
      </div>
    </>
  );
}
